// Stand-in for `next/navigation` under Vitest. The real redirect() works by
// throwing; this one throws something a test can recognise.
export class RedirectSignal extends Error {
  readonly path: string

  constructor(path: string) {
    super(`redirect to ${path}`)
    this.name = 'RedirectSignal'
    this.path = path
  }
}

export function redirect(path: string): never {
  throw new RedirectSignal(path)
}
