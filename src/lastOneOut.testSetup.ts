// The last one out of a test turns over the hourglasses.
//
// Words stay on a screen for a few seconds (ui/hourglass.ts), on a real clock. A test is
// done sooner. Its page is put away, and on a busy machine the sand still ran out into it:
// "document is not defined", and fourteen thousand green tests ended red.
//
// These alone, for a page is right to leave them running. Any other clock that rings into
// a page that is gone was forgotten by somebody, and is to be heard.

import { afterAll, vi } from 'vitest'

if (typeof document !== 'undefined') {
  const running: (() => void)[] = []
  vi.doMock('./ui/hourglass', async (real) => {
    const its = await real<typeof import('./ui/hourglass')>()
    return {
      ...its,
      createHourglass: () => {
        const glass = its.createHourglass()
        return {
          ...glass,
          after: (...words: Parameters<typeof glass.after>) => {
            const stop = glass.after(...words)
            running.push(stop)
            return stop
          },
        }
      },
    }
  })
  afterAll(() => running.forEach((stop) => stop()))
}
