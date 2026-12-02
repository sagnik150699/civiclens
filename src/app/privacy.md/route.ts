import { discoveryMarkdownResponse } from '@/lib/markdown-response';

export function GET() {
  return discoveryMarkdownResponse('privacy');
}
