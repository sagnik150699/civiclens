import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { AGENT_SEARCH_PATH, AGENT_SEARCH_STANDARD_PATH, handleAgentSearch } from '@/lib/agent-search';
import { SESSION_COOKIE, isSessionValid } from '@/lib/auth';
import { cleanUpWhenDue } from '@/lib/store';

/** HTML pages that have a Markdown twin, served when an agent asks for text/markdown. */
const MARKDOWN_TWINS: Record<string, string> = {
  '/': '/index.md',
  '/privacy': '/privacy.md',
};

function wantsMarkdown(request: NextRequest): boolean {
  return (request.headers.get('accept') ?? '').toLowerCase().includes('text/markdown');
}

/** Whether the request carries a live staff session. A database problem reads as "no". */
async function isStaff(request: NextRequest): Promise<boolean> {
  try {
    return await isSessionValid(request.cookies.get(SESSION_COOKIE)?.value);
  } catch {
    return false;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isPageView = request.method === 'GET' || request.method === 'HEAD';

  if (pathname === AGENT_SEARCH_PATH || pathname === AGENT_SEARCH_STANDARD_PATH) {
    // Route handlers cannot export the HTTP QUERY method, so it is answered here.
    return request.method === 'QUERY' ? handleAgentSearch(request) : NextResponse.next();
  }

  // Old counts and ended sessions are deleted on time whoever is visiting,
  // not only when the next report or sign-in happens to arrive.
  if (isPageView) cleanUpWhenDue();

  const markdownPath = MARKDOWN_TWINS[pathname];
  if (markdownPath && isPageView && wantsMarkdown(request)) {
    return NextResponse.rewrite(new URL(markdownPath, request.url));
  }

  // Only page views are turned away here. The dashboard page, the photo
  // address and every staff action check the session again themselves.
  if (isPageView && pathname === '/admin' && !(await isStaff(request))) {
    return NextResponse.redirect(new URL('/login', request.url));
  }
  if (isPageView && pathname === '/login' && (await isStaff(request))) {
    return NextResponse.redirect(new URL('/admin', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/', '/privacy', '/admin', '/login', '/agent-search', '/.well-known/search'],
};
