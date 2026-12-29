// The last one out of a test winds down the clocks.
//
// The words on a screen stay up for a few seconds on a real clock (ui/hourglass.ts). A
// test is done sooner, its page is put away, and on a busy machine the clock still rings:
// "document is not defined", and a run of fourteen thousand green tests ends red.

import { afterAll } from 'vitest'

if (typeof document !== 'undefined') {
  const wind = globalThis.setTimeout
  const wound: ReturnType<typeof setTimeout>[] = []
  globalThis.setTimeout = Object.assign((...how: Parameters<typeof wind>) => {
    const clock = wind(...how)
    wound.push(clock)
    return clock
  }, wind)
  afterAll(() => wound.forEach((clock) => clearTimeout(clock)))
}
