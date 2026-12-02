import type { NextConfig } from 'next';

/**
 * Read by vinext (the Next.js API surface on Vite) at build time. Only the
 * options vinext honours are set here: the upload size and response headers.
 */

// Every outside origin the pages talk to is named here, and nothing else is
// allowed. 'unsafe-inline' stays on scripts because the framework writes its
// hydration data as inline scripts in pre-rendered pages, where a per-request
// nonce is not possible.
// React's development build needs eval() for its debugging tools. The
// production build never uses it, so it is allowed in local development only.
const devOnlyEval = process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'";

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${devOnlyEval} https://challenges.cloudflare.com`,
  "style-src 'self' 'unsafe-inline'",
  // Map tiles come from OpenStreetMap.
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org",
  "font-src 'self' data:",
  // The "use my location" button asks OpenStreetMap for the address of a point.
  "connect-src 'self' https://nominatim.openstreetmap.org",
  'frame-src https://challenges.cloudflare.com',
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  'upgrade-insecure-requests',
].join('; ');

// The same policy the photo route sets on its own answers (a test keeps the
// two equal).
const photoContentSecurityPolicy = "default-src 'none'; frame-ancestors 'none'; sandbox";

// Pages that have a Markdown twin at the same address, chosen by the Accept
// header (see src/proxy.ts).
const negotiatedPages = ['/', '/privacy'];

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      // A report may carry one photo of up to 5 MB. The default limit of 1 MB
      // would reject most phone photos.
      bodySizeLimit: '6mb',
    },
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: contentSecurityPolicy,
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            // Location is for the "use my location" button on the report form.
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(self)',
          },
        ],
      },
      {
        // A stored photo is shown as a picture and can do nothing else. A rule
        // here replaces the policy a route sets for itself, so the photo
        // address gets its own rule; of two matching rules the later one wins.
        source: '/admin/photos/:id',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: photoContentSecurityPolicy,
          },
        ],
      },
      // Both versions of a negotiated page say that the answer depends on the
      // Accept header, so a cache never hands one out for the other. Vary
      // values add up; they do not replace what a page sets for itself.
      ...negotiatedPages.map((source) => ({
        source,
        headers: [{ key: 'Vary', value: 'Accept' }],
      })),
    ];
  },
};

export default nextConfig;
