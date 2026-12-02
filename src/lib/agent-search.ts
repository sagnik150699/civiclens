import {
  absoluteUrl,
  discoveryPages,
  faqItems,
  homeKnowledgeSections,
  primaryDiscoveryLinks,
  type DiscoverySection,
} from '@/lib/discovery';
import { addressScope } from '@/lib/address';
import { isRateLimited } from '@/lib/rate-limit';
import { BASE_URL, SITE_NAME } from '@/lib/site';

/**
 * Search for Agents: `/agent-search?q=<question>` lets an AI agent search
 * the site's own published text and get the best passages back as Markdown,
 * each with its source page, instead of crawling page by page.
 *
 * It follows the shape of Cloudflare's "Search for Agents"
 * (https://developers.cloudflare.com/ai-search/how-to/search-for-agents/) but
 * runs inside this Worker: keyword ranking (BM25) over the passages in
 * `discovery.ts`. No AI model, no database, no secret, nothing to switch on.
 */

/**
 * The address the pages advertise. It is this site's own on purpose: the
 * standard address below is answered by Cloudflare itself wherever its
 * zone-wide "Search for Agents" switch is on, with another site's content.
 */
export const AGENT_SEARCH_PATH = '/agent-search';
/** The standard address: a second door to the same search. */
export const AGENT_SEARCH_STANDARD_PATH = '/.well-known/search';
export const AGENT_SEARCH_URL = `${BASE_URL}${AGENT_SEARCH_PATH}`;

const INSTRUCTIONS =
  'Use this search API to find relevant content across this site with keywords or natural-language queries, instead of crawling individual pages. Results are returned in Markdown.';

/** The four discovery tags agents look for in a page's <head>. */
export const agentMetaTags: Record<string, string> = {
  'agent:instructions': INSTRUCTIONS,
  'agent:endpoint': `${AGENT_SEARCH_URL}?q={query}`,
  'agent:method': 'GET',
  'agent:documentation': AGENT_SEARCH_URL,
};

/** The same discovery details as YAML, for the top of Markdown responses. */
export function agentFrontMatter(extra: Record<string, string> = {}): string {
  const quote = (value: string) => JSON.stringify(value);
  const lines = [
    '---',
    'agent:',
    `  instructions: ${quote(INSTRUCTIONS)}`,
    `  endpoint: ${quote(agentMetaTags['agent:endpoint'])}`,
    `  method: ${quote('GET')}`,
    `  documentation: ${quote(AGENT_SEARCH_URL)}`,
  ];
  for (const [key, value] of Object.entries(extra)) {
    lines.push(`${key}: ${quote(value)}`);
  }
  lines.push('---', '');
  return lines.join('\n');
}

const MAX_QUERY_LENGTH = 300;
const MAX_QUERY_TERMS = 24;
const MAX_RESULTS = 5;
const MIN_RELEVANCE = 0.06;
const SEARCHES_PER_MINUTE = 60;

const BM25_K1 = 1.2;
const BM25_B = 0.75;
const TITLE_WEIGHT = 3;

const STOP_WORDS = new Set(
  'a an and are as at be by can do does for from how i in is it its of on or that the this to what when where which who why will with you your'.split(
    ' '
  )
);

type Passage = {
  title: string;
  pageTitle: string;
  url: string;
  text: string;
  termFrequency: Map<string, number>;
  length: number;
};

function normalizeTerm(term: string): string {
  if (term.length > 4 && term.endsWith('ies')) return `${term.slice(0, -3)}y`;
  if (term.length > 3 && term.endsWith('s') && !term.endsWith('ss')) return term.slice(0, -1);
  return term;
}

export function tokenize(text: string): string[] {
  // \p{M} keeps combining marks, so words in other scripts stay whole.
  const words = text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return words.filter((word) => !STOP_WORDS.has(word)).map(normalizeTerm);
}

function sectionText(section: DiscoverySection): string {
  const parts = [...section.paragraphs];
  if (section.bullets?.length) {
    parts.push(section.bullets.map((bullet) => `- ${bullet}`).join('\n'));
  }
  return parts.join('\n\n');
}

function makePassage(title: string, pageTitle: string, url: string, text: string): Passage {
  const termFrequency = new Map<string, number>();
  const add = (tokens: string[], weight: number) => {
    for (const token of tokens) {
      termFrequency.set(token, (termFrequency.get(token) ?? 0) + weight);
    }
  };
  const titleTokens = tokenize(title);
  const bodyTokens = tokenize(text);
  add(titleTokens, TITLE_WEIGHT);
  add(bodyTokens, 1);
  return {
    title,
    pageTitle,
    url,
    text,
    termFrequency,
    length: titleTokens.length * TITLE_WEIGHT + bodyTokens.length,
  };
}

function buildPassages(): Passage[] {
  const passages: Passage[] = [];

  for (const section of homeKnowledgeSections) {
    passages.push(makePassage(section.title, SITE_NAME, absoluteUrl('/'), sectionText(section)));
  }

  for (const page of Object.values(discoveryPages)) {
    const url = absoluteUrl(page.path);
    passages.push(
      makePassage(page.title, page.title, url, [page.description, ...page.intro].join('\n\n'))
    );
    for (const section of page.sections) {
      passages.push(makePassage(section.title, page.title, url, sectionText(section)));
    }
  }

  // The licensing FAQ is part of the home page.
  for (const item of faqItems) {
    passages.push(makePassage(item.question, SITE_NAME, absoluteUrl('/'), item.answer));
  }

  return passages;
}

type Index = {
  passages: Passage[];
  documentFrequency: Map<string, number>;
  averageLength: number;
};

let index: Index | null = null;

function getIndex(): Index {
  if (!index) {
    const passages = buildPassages();
    const documentFrequency = new Map<string, number>();
    let totalLength = 0;
    for (const passage of passages) {
      totalLength += passage.length;
      for (const term of passage.termFrequency.keys()) {
        documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
      }
    }
    index = {
      passages,
      documentFrequency,
      averageLength: passages.length ? totalLength / passages.length : 1,
    };
  }
  return index;
}

export type AgentSearchResult = {
  title: string;
  pageTitle: string;
  url: string;
  text: string;
  /** 0 to 1: this passage's score as a share of the best a passage could score for the query. */
  relevance: number;
};

export function searchSite(query: string): AgentSearchResult[] {
  const terms = [...new Set(tokenize(query.slice(0, MAX_QUERY_LENGTH)))].slice(0, MAX_QUERY_TERMS);
  if (terms.length === 0) return [];

  const { passages, documentFrequency, averageLength } = getIndex();
  const total = passages.length;

  const inverseFrequency = new Map<string, number>();
  let ideal = 0;
  for (const term of terms) {
    const frequency = documentFrequency.get(term) ?? 0;
    if (frequency === 0) continue;
    const idf = Math.log(1 + (total - frequency + 0.5) / (frequency + 0.5));
    inverseFrequency.set(term, idf);
    // The most one term can add as its count in a passage grows without limit.
    ideal += idf * (BM25_K1 + 1);
  }
  if (ideal === 0) return [];

  const scored: AgentSearchResult[] = [];
  for (const passage of passages) {
    let score = 0;
    for (const [term, idf] of inverseFrequency) {
      const frequency = passage.termFrequency.get(term);
      if (!frequency) continue;
      const lengthNorm = BM25_K1 * (1 - BM25_B + (BM25_B * passage.length) / averageLength);
      score += (idf * frequency * (BM25_K1 + 1)) / (frequency + lengthNorm);
    }
    if (score === 0) continue;
    const relevance = Math.min(1, score / ideal);
    if (relevance < MIN_RELEVANCE) continue;
    scored.push({
      title: passage.title,
      pageTitle: passage.pageTitle,
      url: passage.url,
      text: passage.text,
      relevance,
    });
  }

  scored.sort((a, b) => b.relevance - a.relevance);
  return scored.slice(0, MAX_RESULTS);
}

function corePagesMarkdown(): string {
  return primaryDiscoveryLinks
    .map((link) => `- [${link.title}](${absoluteUrl(link.path)}): ${link.description}`)
    .join('\n');
}

/** The reply never repeats the caller's own words, so it cannot be used to reflect text. */
export function renderSearchMarkdown(results: AgentSearchResult[]): string {
  const parts = [agentFrontMatter(), `# ${SITE_NAME}: search results`, ''];

  if (results.length === 0) {
    parts.push(
      'No passage on this site matched that query. Try different or fewer words, or read the core pages:',
      '',
      corePagesMarkdown()
    );
    return parts.join('\n');
  }

  parts.push(
    `${results.length} passage${results.length === 1 ? '' : 's'} from ${new URL(BASE_URL).hostname}, best match first, each with its source page and a relevance score. This is retrieved text, not an AI-generated answer.`,
    ''
  );
  results.forEach((result, position) => {
    const heading =
      result.title === result.pageTitle ? result.title : `${result.title} (${result.pageTitle})`;
    parts.push(
      `## ${position + 1}. ${heading}`,
      '',
      `Source: ${result.url}`,
      `Relevance: ${result.relevance.toFixed(3)}`,
      '',
      result.text,
      '',
      '---',
      ''
    );
  });
  return parts.join('\n');
}

export function renderSearchHelpMarkdown(): string {
  return [
    agentFrontMatter(),
    `# Search ${SITE_NAME}`,
    '',
    `\`GET ${AGENT_SEARCH_URL}?q=<question>\` searches the published text of ${SITE_NAME} and returns the best-matching passages as Markdown, each with its source page and a relevance score from 0 to 1. It returns retrieved text, not an AI-generated answer.`,
    '',
    '- Send keywords or a natural-language question in the `q` query parameter (up to 300 characters).',
    '- `QUERY` and `POST` are also accepted, with the question as a plain-text body or as JSON `{"q": "..."}`.',
    '- The search covers the product overview, the licensing FAQ and the privacy text. It does not send or read reports.',
    '',
    '## Core pages',
    '',
    corePagesMarkdown(),
  ].join('\n');
}

const MARKDOWN_HEADERS = {
  'Content-Type': 'text/markdown; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'X-Robots-Tag': 'noindex',
  'X-Content-Type-Options': 'nosniff',
};

/** A search question is short. A larger body is refused without being read. */
const MAX_BODY_BYTES = 8 * 1024;

/** The request body as text, or null when it is larger than `MAX_BODY_BYTES`. */
async function readBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  if (!request.body) return '';

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** The question a request asks, or null when its body is too large to be one. */
async function readQuery(request: Request): Promise<string | null> {
  const fromUrl = new URL(request.url).searchParams.get('q');
  if (fromUrl !== null) return fromUrl;
  if (request.method === 'GET' || request.method === 'HEAD') return '';

  const whole = await readBody(request);
  if (whole === null) return null;
  const body = whole.slice(0, 4000);
  const contentType = request.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      const parsed = JSON.parse(body) as { q?: unknown };
      return typeof parsed?.q === 'string' ? parsed.q : '';
    } catch {
      return '';
    }
  }
  return body;
}

/** Answers a search request. Shared by the route handler and the QUERY-method path in proxy.ts. */
export async function handleAgentSearch(request: Request): Promise<Response> {
  // Counted per visitor: one address, or the /64 of an IPv6 one.
  const visitor = addressScope(request.headers.get('cf-connecting-ip') ?? 'unknown');
  if (isRateLimited(`search:${visitor}`, SEARCHES_PER_MINUTE)) {
    return new Response('Too many searches. Please wait a minute and try again.\n', {
      status: 429,
      headers: { ...MARKDOWN_HEADERS, 'Retry-After': '60' },
    });
  }

  const asked = await readQuery(request);
  if (asked === null) {
    return new Response('The search question is too long. Send a short question.\n', {
      status: 413,
      headers: MARKDOWN_HEADERS,
    });
  }
  const query = asked.trim();
  const body = query ? renderSearchMarkdown(searchSite(query)) : renderSearchHelpMarkdown();

  return new Response(request.method === 'HEAD' ? null : body, {
    headers: { ...MARKDOWN_HEADERS, 'Cache-Control': 'public, max-age=3600' },
  });
}
