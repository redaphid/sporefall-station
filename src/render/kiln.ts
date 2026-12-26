// Bakes the pictures of fire, spores and blasts (cellClips.ts) in the time a phone
// has left over, and not in the time it has not.
//
// They used to be baked in the frame itself, a page or two each, whatever else was
// going on: a phone that was already late with a frame was made later. There are six
// hundred of them, so it was late for the whole of the first corridor.

import { bakeAhead, nextOf, type ClipBook } from './cellClips'

/** What a browser gives for `requestIdleCallback`. Safari has none. */
export interface Idle {
  request: (go: (left: Pick<IdleDeadline, 'timeRemaining' | 'didTimeout'>) => void, options: { timeout: number }) => unknown
  now: () => number
}
const browser = (): Idle | undefined =>
  typeof requestIdleCallback === 'function' ? { request: (go, options) => requestIdleCallback(go, options), now: () => performance.now() } : undefined

export const KILN = {
  /** Milliseconds without a moment to spare after which one page is baked anyway:
   * a phone that never rests still gets there. */
  patience: 100,
  /** The same, while something on screen goes about in a borrowed picture. */
  hurry: 30,
  /** Milliseconds of the spare time that are left alone. */
  margin: 1,
  /** What is left of the cost of a page after a frame that could not afford it. */
  hope: 0.85,
} as const

export class Kiln {
  private asked = false
  /** What the next page is thought to cost, in ms: it is not started with less to
   * spare. What the last one did, and a little less for every frame that had not got
   * it, or one dear page would shut the kiln. */
  private cost = 0

  constructor(private readonly idle: Idle | undefined = browser()) {}

  /** Call once a drawn frame. */
  tend(books: readonly ClipBook[]): void {
    if (!this.idle) return bakeAhead(books)
    if (this.asked || !nextOf(books)) return
    this.asked = true
    const { request, now } = this.idle
    request((left) => {
      this.asked = false
      // `patience` is up: one page, whether there is time or not.
      let owed = left.didTimeout
      const before = this.cost
      for (let next = nextOf(books); next && (owed || left.timeRemaining() - KILN.margin > this.cost); next = nextOf(books)) {
        const from = now()
        next.bakeNext()
        this.cost = now() - from
        owed = false
      }
      if (this.cost === before) this.cost *= KILN.hope
      for (const b of books) b.wanted = false
    }, { timeout: books.some((b) => b.wanted) ? KILN.hurry : KILN.patience })
  }
}
