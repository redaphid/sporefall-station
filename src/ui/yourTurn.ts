// "Four." "Four what?" "Floor four. Go on, then." And over comes a link: the same station,
// the same first cards, and a number to beat.
//
// All of it stands in the link. Nobody keeps a copy, so there is nobody in it either: no
// name, no phone, nothing about whoever sent it but how far they got. After thirty days it
// has said its piece. Whatever a stranger writes in there instead is no turn at all, and
// they get the game as it is.

import type { DepthLog } from './deepest'

export interface Turn {
  readonly seed: number
  /** Where whoever sent it was stopped. */
  readonly floor: number
}

const DAY_MS = 86_400_000
/** How long a turn waits. The link says until which day, at Greenwich. */
export const TURN_DAYS = 30
/** Nobody has been this far down. A number past it is not a floor (deepest.ts). */
const NO_SUCH_FLOOR = 1000
const LAST_SEED = 0xffff_ffff

const today = (now: number): number => Math.floor(now / DAY_MS)

/** What stands behind `?turn=`: the way it is written, seed, floor, `n` for the normal
 * rules, last day. */
export const turnCode = ({ seed, floor }: Turn, now: number): string => `1-${(seed >>> 0).toString(36)}-${floor}-n-${(today(now) + TURN_DAYS).toString(36)}`

/** `over`: it was one once. `broken`: it never was, or somebody has been at it. */
export const readTurn = (code: string, now: number): Turn | 'over' | 'broken' => {
  const [, seed36, floors, day36] = /^1-([0-9a-z]{1,7})-([1-9]\d{0,2})-n-([0-9a-z]{1,4})$/.exec(code) ?? []
  if (!seed36) return 'broken'
  const [seed, floor, last] = [parseInt(seed36, 36), Number(floors), parseInt(day36, 36)]
  // A clock may be a day out. Nobody gives a longer turn than there is.
  if (seed > LAST_SEED || floor >= NO_SUCH_FLOOR || last > today(now) + TURN_DAYS + 1) return 'broken'
  return today(now) > last ? 'over' : { seed, floor }
}

/** The words under the button on the menu. */
export const turnLine = ({ floor }: Turn): string => `Same map, same first cards. Beat floor ${floor}`

/** For whoever opened one that is none. */
export const noTurnWords = (why: 'over' | 'broken'): string => (why === 'over' ? `That turn is over. They last ${TURN_DAYS} days` : 'That link is broken. Here is the game')

/** The log of depths (deepest.ts), which on this very station says at the end who won. */
export const withTurn = (log: DepthLog, turn: Turn, seed: () => number): DepthLog => ({
  see: (view) => log.see(view),
  nameOf: (floor) => log.nameOf(floor),
  epitaph: (floor) => {
    if (seed() >>> 0 !== turn.seed) return log.epitaph(floor)
    if (floor > turn.floor) return `you beat floor ${turn.floor}`
    return floor === turn.floor ? 'as far as your friend' : `your friend got to floor ${turn.floor}`
  },
})

/** Hand it over: by the phone's own sheet, or else onto the clipboard. Returns what to say
 * about it, or nothing when they thought better of it. */
export const passTurn = async (url: string, floor: number): Promise<string | undefined> => {
  const text = `Your turn. Same map, same first cards. Beat floor ${floor}.`
  try {
    if (navigator.share) {
      await navigator.share({ title: 'Sporefall Station', text, url })
      return 'Sent'
    }
  } catch (e) {
    if ((e as { name?: unknown } | null)?.name === 'AbortError') return undefined
    // No sheet for this page, or none for a press on a controller.
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`)
    return 'Link copied'
  } catch {
    return 'Could not copy'
  }
}
