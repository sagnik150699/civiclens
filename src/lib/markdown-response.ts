import { agentFrontMatter } from '@/lib/agent-search';
import {
  absoluteUrl,
  buildDiscoveryMarkdown,
  buildHomeMarkdown,
  discoveryPages,
  type DiscoveryPageKey,
} from '@/lib/discovery';
import { SITE_NAME } from '@/lib/site';

/**
 * Markdown twins of the HTML pages, for AI agents. Each starts with YAML front
 * matter that tells an agent how to search the site, and names the HTML page
 * as canonical so search engines do not treat the twin as duplicate content.
 */
function markdownResponse(
  markdown: string,
  meta: { title: string; description: string; canonicalPath: string }
): Response {
  const frontMatter = agentFrontMatter({ title: meta.title, description: meta.description });
  return new Response(frontMatter + markdown, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      Link: `<${absoluteUrl(meta.canonicalPath)}>; rel="canonical"`,
      Vary: 'Accept',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export function discoveryMarkdownResponse(pageKey: DiscoveryPageKey): Response {
  const page = discoveryPages[pageKey];
  return markdownResponse(buildDiscoveryMarkdown(pageKey), {
    title: page.title,
    description: page.description,
    canonicalPath: page.path,
  });
}

export function homeMarkdownResponse(): Response {
  return markdownResponse(buildHomeMarkdown(), {
    title: SITE_NAME,
    description: `What ${SITE_NAME} is, how residents and staff use it, and how it is licensed.`,
    canonicalPath: '/',
  });
}
