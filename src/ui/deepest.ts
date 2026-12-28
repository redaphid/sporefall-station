// How far down has this phone been?
//
// The last screen said "Made it to floor 3" and forgot it. Now somebody scratches a
// mark in the wall of the lift, on the deck where you got out, and leaves the old one
// standing until you pass it. It is a memory and nothing else: no rule reads it, it
// goes nowhere, and every phone at the table keeps its own.
//
// The mark is made on arrival, not at the end. Whoever closes the page on floor 8 has
// been on floor 8.

import { shelf } from '../app/shelf'
import type { RenderView } from '../app/session'

const STORAGE_KEY = 'sporefall.deepest'
/** Nobody has been this far down. A number past it is not a floor. */
const NO_SUCH_FLOOR = 1000

/** The deepest floor of all runs before, or 0 for none: anything but an honest note
 * counts as none. Better to say nothing than a wrong number. */
export const parseDeepest = (raw: unknown): number => {
  if (typeof raw !== 'object' || raw === null || (raw as { v?: unknown }).v !== 1) return 0
  const { floor } = raw as { floor?: unknown }
  return typeof floor === 'number' && Number.isInteger(floor) && floor >= 1 && floor < NO_SUCH_FLOOR ? floor : 0
}

export const loadDeepest = (): number => {
  try {
    return parseDeepest(JSON.parse(shelf()?.getItem(STORAGE_KEY) ?? 'null'))
  } catch {
    return 0 // no storage, or not ours
  }
}

/** Another tab may have been deeper in the meantime: a mark is never moved up. */
export const saveDeepest = (floor: number): void => {
  if (floor <= loadDeepest()) return
  try {
    shelf()?.setItem(STORAGE_KEY, JSON.stringify({ v: 1, floor }))
  } catch {
    // No room for the new number. The old one stands: short by a floor, and still theirs.
  }
}

/** For the start menu. The first deck is where everybody has been. */
export const deepestLine = (floor: number): string | undefined => (floor > 1 ? `Your deepest: floor ${floor}` : undefined)

export interface DepthLog {
  /** Look at one frame. */
  see(view: Pick<RenderView, 'runEpoch' | 'floor' | 'self' | 'standIn' | 'mode'>): void
  /** The name of a floor just reached. It says once in a run that nobody holding this
   * phone has been so deep. */
  nameOf(floor: number): string
  /** What the last screen adds about a run that got to `floor`. */
  epitaph(floor: number): string | undefined
}

/** `mark` is what the phone remembers; `keep` is called with every new one. */
export const createDepthLog = (mark: number, keep: (floor: number) => void): DepthLog => {
  let run: number | undefined
  /** The mark as this run found it. With none there is nothing to compare with. */
  let before = mark
  /** The deepest floor of this run that we stood on alive. */
  let reached = 0
  let told = false
  return {
    see({ runEpoch, floor, self, standIn, mode }) {
      if (runEpoch !== run) [run, before, reached, told] = [runEpoch, mark, 0, false]
      // Whoever is dead for good only watches the others go down. And where nobody
      // can lose, a floor is a walk.
      // Two at one screen hold it together: it is down there with either of them.
      const here = standIn ?? self
      if (!here || here.dead || mode === 'casual') return
      reached = Math.max(reached, floor)
      if (reached > mark) keep((mark = reached))
    },
    nameOf(floor) {
      const news = before > 0 && floor > before && floor === reached && !told
      told ||= news
      return `FLOOR ${floor}${news ? ' — DEEPEST YET' : ''}`
    },
    epitaph(floor) {
      if (before === 0 || (floor === 1 && mark === 1)) return undefined
      if (floor !== mark) return `your deepest is floor ${mark}`
      return floor > before ? 'your deepest yet' : 'as deep as ever'
    },
  }
}
