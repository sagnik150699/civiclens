// Stand-in for the `cloudflare:workers` runtime module under Vitest. It starts
// with no bindings; a test that needs the database or the photo bucket puts a
// fake one on this object (see src/test/fakes.ts).
export const env: Record<string, unknown> = {};
