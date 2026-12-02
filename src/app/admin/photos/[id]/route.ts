import { isStaffRequest } from '@/lib/auth';
import { describeError } from '@/lib/errors';
import { isPhotoType, readPhoto } from '@/lib/photos';
import { issueIdSchema } from '@/lib/schemas';
import { findIssuePhoto } from '@/lib/store';

// A report's photo, for signed-in staff only. Everyone else gets the same
// "not found" whether or not the report or its photo exists.
export const dynamic = 'force-dynamic';

function notFound(): Response {
  return new Response('Not found\n', {
    status: 404,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await isStaffRequest())) return notFound();

    const id = issueIdSchema.safeParse((await params).id);
    if (!id.success) return notFound();

    const photo = await findIssuePhoto(id.data);
    if (!photo || !isPhotoType(photo.type)) return notFound();

    const stored = await readPhoto(photo.key);
    if (!stored) return notFound();

    return new Response(stored.body, {
      headers: {
        // The type was decided from the file's own bytes when it was stored.
        'Content-Type': photo.type,
        'Content-Length': String(stored.size),
        'Content-Disposition': 'inline',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        // An uploaded file is shown as a picture and can do nothing else.
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Robots-Tag': 'noindex',
      },
    });
  } catch (error) {
    console.error('A report photo could not be served:', describeError(error));
    return notFound();
  }
}
