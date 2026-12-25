import type { SimEvent } from '../game/types'

/** `actual`, as the build that recorded `expected` would have written it.
 *
 * Deaths have carried the killing blow (`dir`, `force`) since issue 179. A tape
 * or a `?state=` link from before then holds bare ones, and comparing them
 * whole would call every old replay that shows a death a divergence. */
export const asRecorded = (expected: readonly SimEvent[], actual: readonly SimEvent[]): SimEvent[] =>
  actual.map((ev, i) => {
    const was = expected[i]
    if (ev.type !== 'death' || was?.type !== 'death' || was.force !== undefined) return ev
    const bare = { ...ev }
    delete bare.dir
    delete bare.force
    return bare
  })
