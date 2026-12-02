/** How "<" is written inside JSON in a script tag: a backslash, then u003c. */
const LESS_THAN_ESCAPE = `${String.fromCharCode(92)}u003c`;

/**
 * JSON for a `<script type="application/ld+json">` tag. "<" is written as an
 * escape, so no text inside the data can close the tag or open another one.
 */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, LESS_THAN_ESCAPE);
}
