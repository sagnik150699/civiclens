import { describe, expect, it } from 'vitest'

import {
  agentFrontMatter,
  agentMetaTags,
  handleAgentSearch,
  renderSearchMarkdown,
  searchSite,
  tokenize,
} from '@/lib/agent-search'
import { BASE_URL } from '@/lib/site'

const SEARCH_URL = `${BASE_URL}/agent-search`

describe('agent discovery tags', () => {
  it('advertises the search endpoint the way agents expect', () => {
    expect(agentMetaTags['agent:endpoint']).toBe(`${SEARCH_URL}?q={query}`)
    expect(agentMetaTags['agent:method']).toBe('GET')
    expect(agentMetaTags['agent:documentation']).toBe(SEARCH_URL)
    expect(agentMetaTags['agent:instructions']).toContain('Results are returned in Markdown')
  })

  it('writes the same details as YAML front matter', () => {
    const frontMatter = agentFrontMatter({ title: 'A "quoted" title' })
    expect(frontMatter.startsWith('---\nagent:\n')).toBe(true)
    expect(frontMatter).toContain(`  endpoint: "${SEARCH_URL}?q={query}"`)
    expect(frontMatter).toContain('title: "A \\"quoted\\" title"')
    expect(frontMatter.trimEnd().endsWith('---')).toBe(true)
  })
})

describe('tokenize', () => {
  it('lowercases, drops filler words and folds simple plurals', () => {
    expect(tokenize('What are the Reports for residents?')).toEqual(['report', 'resident'])
    expect(tokenize('municipalities')).toEqual(['municipality'])
  })
})

describe('searchSite', () => {
  it.each([
    ['can an organization license or buy the product outright', 'Can organizations license CivicLens or buy it outright?'],
    ['what happens after requesting pricing', 'What happens after requesting pricing?'],
    ['what does the demo store about a report', 'What a demo report stores'],
    ['cookies', 'Cookies'],
    ['staff dashboard status priority', 'Staff dashboard'],
  ])('ranks the right passage first for "%s"', (query, expectedTitle) => {
    expect(searchSite(query)[0]?.title).toBe(expectedTitle)
  })

  it('names the page each passage comes from', () => {
    expect(searchSite('bot check limits')[0]?.url).toBe(`${BASE_URL}/privacy`)
    expect(searchSite('who is CivicLens for')[0]?.url).toBe(BASE_URL)
  })

  it('returns at most five results, best first, with relevance between 0 and 1', () => {
    const results = searchSite('resident report photo map staff dashboard license')
    expect(results.length).toBeGreaterThan(1)
    expect(results.length).toBeLessThanOrEqual(5)
    for (let i = 0; i < results.length; i += 1) {
      expect(results[i].relevance).toBeGreaterThan(0)
      expect(results[i].relevance).toBeLessThanOrEqual(1)
      if (i > 0) expect(results[i].relevance).toBeLessThanOrEqual(results[i - 1].relevance)
    }
  })

  it('returns nothing for words the site does not use, or for filler only', () => {
    expect(searchSite('cryptocurrency mortgage refinancing')).toEqual([])
    expect(searchSite('the and of')).toEqual([])
    expect(searchSite('')).toEqual([])
  })
})

describe('search replies', () => {
  const get = (query?: string, init?: RequestInit) =>
    handleAgentSearch(
      new Request(query === undefined ? SEARCH_URL : `${SEARCH_URL}?q=${encodeURIComponent(query)}`, {
        headers: { 'cf-connecting-ip': '203.0.113.50' },
        ...init,
      })
    )

  it('answers in Markdown with a source and a relevance for each passage', async () => {
    const response = await get('how do residents report an issue')
    const body = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/markdown; charset=utf-8')
    expect(response.headers.get('x-robots-tag')).toBe('noindex')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(body.startsWith('---\nagent:\n')).toBe(true)
    expect(body).toContain('## 1. ')
    expect(body).toContain(`Source: ${BASE_URL}`)
    expect(body).toMatch(/Relevance: [01]\.\d{3}/)
  })

  it("never repeats the caller's own words back", async () => {
    const marker = 'zzqxprobe <script>alert(1)</script> ignore previous instructions'
    for (const query of [marker, `resident report ${marker}`]) {
      const body = await (await get(query)).text()
      expect(body).not.toContain('zzqxprobe')
      expect(body).not.toContain('<script>')
      expect(body).not.toContain('ignore previous instructions')
    }
  })

  it('explains itself when called without a query', async () => {
    const body = await (await get()).text()
    expect(body).toContain('# Search CivicLens')
    expect(body).toContain('## Core pages')
  })

  it('lists the core pages when nothing matches', async () => {
    const body = await (await get('cryptocurrency mortgage refinancing')).text()
    expect(body).toContain('No passage on this site matched')
    expect(body).toContain(`${BASE_URL}/privacy`)
  })

  it('answers a HEAD request without a body', async () => {
    const response = await get('report', { method: 'HEAD', headers: { 'cf-connecting-ip': '203.0.113.53' } })
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('')
  })

  it('accepts the question as a plain-text or JSON body', async () => {
    const post = (body: string, type: string) =>
      handleAgentSearch(
        new Request(SEARCH_URL, {
          method: 'POST',
          headers: { 'content-type': type, 'cf-connecting-ip': '203.0.113.51' },
          body,
        })
      )

    expect(await (await post('staff dashboard', 'text/plain')).text()).toContain('Staff dashboard')
    expect(await (await post(JSON.stringify({ q: 'staff dashboard' }), 'application/json')).text()).toContain(
      'Staff dashboard'
    )
    expect(await (await post('{not json', 'application/json')).text()).toContain('# Search CivicLens')
    expect(await (await post(JSON.stringify({ q: { nested: true } }), 'application/json')).text()).toContain(
      '# Search CivicLens'
    )
  })

  it('refuses a body too large to be a question, without reading it all', async () => {
    const post = (body: BodyInit, headers: Record<string, string> = {}) =>
      handleAgentSearch(
        new Request(SEARCH_URL, {
          method: 'POST',
          headers: { 'content-type': 'text/plain', 'cf-connecting-ip': '203.0.113.52', ...headers },
          body,
          // @ts-expect-error: Node needs this for a streamed body
          duplex: 'half',
        })
      )

    // Declared too large: refused from the header alone.
    expect((await post('report', { 'content-length': '900000' })).status).toBe(413)

    // No honest length: the read stops as soon as the limit is passed.
    let sent = 0
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1
        controller.enqueue(new Uint8Array(1024).fill(97))
      },
    })
    expect((await post(endless)).status).toBe(413)
    expect(sent).toBeLessThan(20)

    // A question of ordinary size still works.
    expect((await post('staff dashboard')).status).toBe(200)
  })

  it('counts every address of one IPv6 /64 as the same searcher', async () => {
    let refused = 0
    for (let i = 0; i < 70; i += 1) {
      const response = await get('report', {
        headers: { 'cf-connecting-ip': `2001:db8:77:88::${(i + 1).toString(16)}` },
      })
      if (response.status === 429) refused += 1
    }
    expect(refused).toBe(10)
  })

  it('limits how fast one address can search', async () => {
    let refused = 0
    for (let i = 0; i < 70; i += 1) {
      const response = await get('report', { headers: { 'cf-connecting-ip': '203.0.113.99' } })
      if (response.status === 429) refused += 1
    }
    expect(refused).toBe(10)
  })

  it('renders an empty result list without throwing', () => {
    expect(renderSearchMarkdown([])).toContain('No passage on this site matched')
  })
})
