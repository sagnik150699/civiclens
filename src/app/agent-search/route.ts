import { handleAgentSearch } from '@/lib/agent-search';

// Search for Agents. GET, HEAD and POST arrive here; the HTTP QUERY method is
// answered in proxy.ts, because route handlers cannot export it.
export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return handleAgentSearch(request);
}

export function HEAD(request: Request) {
  return handleAgentSearch(request);
}

export function POST(request: Request) {
  return handleAgentSearch(request);
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, POST, QUERY, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    },
  });
}
