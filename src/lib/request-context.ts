import 'server-only';

import { addressScope } from '@/lib/address';
import { isProduction } from '@/lib/cf-env';

export type RequestContext = {
  /** The visitor's address as Cloudflare saw it. */
  ip: string;
  /** What per-visitor limits are counted against: the address, or the /64 of an IPv6 one. */
  scope: string;
  getCookie(name: string): string | undefined;
  /** Sets a cookie scripts cannot read. A max age of 0 removes it. */
  setCookie(name: string, value: string, maxAgeSeconds: number): void;
};

/**
 * The current request's address and cookies, or null when there is no request
 * (unit tests calling an action directly).
 *
 * The address comes from `CF-Connecting-IP`, which Cloudflare's edge sets and a
 * visitor cannot forge. `X-Forwarded-For` is deliberately never read: a visitor
 * can send any value in it, which is how a per-address limit gets dodged.
 */
export async function getRequestContext(): Promise<RequestContext | null> {
  try {
    const { cookies, headers } = await import('next/headers');
    const [cookieStore, headerList] = await Promise.all([cookies(), headers()]);

    const ip = headerList.get('cf-connecting-ip')?.trim() || (isProduction() ? 'unknown' : '127.0.0.1');

    return {
      ip,
      scope: addressScope(ip),
      getCookie: (name) => cookieStore.get(name)?.value,
      setCookie: (name, value, maxAgeSeconds) => {
        cookieStore.set(name, value, {
          httpOnly: true,
          secure: true,
          // Lax: the cookie is not sent with requests other sites make in the
          // background or by form post, and a staff member who follows a link
          // to the dashboard is still signed in.
          sameSite: 'lax',
          path: '/',
          maxAge: maxAgeSeconds,
        });
      },
    };
  } catch {
    return null;
  }
}
