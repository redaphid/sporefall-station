// A tapped or clicked floor-draft card, waiting to ride out on the local
// player's next InputCmd. The pick is a sim input like any other, so the host
// applies it and replays see it; the UI never touches the loadout itself.
//
// And a card with a mouse resting on it. The cards know one place, the one the ring is
// on: a button takes that card, and so does the clock. Whoever reads with the mouse has
// their finger on another, and lost it to the clock with the arrow still lying there. So
// the ring comes to the arrow, by the same step a stick makes: nothing new is said to
// the sim, to a host or to a tape.

import type { DraftHand } from '../game/entity'
import type { InputSource } from './input'

export interface DraftPickSource extends InputSource {
  /** Take card `index` of the local player's hand on the next sampled command. */
  pick(index: number): void
  /** The mouse has come to card `index`: bring the ring there. */
  point(index: number): void
}

/** How long a step is held while the ring has not moved: a host far away needs a while
 * to hear of it and to say so, and a step may be lost on the way. */
export const STEP_TICKS = 12
/** How long the stick is back in the middle before it can be pushed again. */
const REST_TICKS = 2

/** `hand`: the cards the local player holds right now, if any. */
export const withDraftPicks = (src: InputSource, hand?: () => DraftHand | undefined): DraftPickSource => {
  let queued: number | undefined
  let wanted: number | undefined
  /** The push under way: where the ring was, which way, and for how long. */
  let push: { from: number; dir: number; ticks: number } | undefined
  let rest = 0

  const step = (walking: boolean): number => {
    const cards = hand?.()
    const n = cards?.offer.length ?? 0
    // Whoever takes the stick themselves has the last word.
    if (!cards || wanted === undefined || !(wanted < n) || walking) {
      wanted = push = undefined
      rest = 0
      return 0
    }
    if (push && (cards.cursor !== push.from || push.ticks >= STEP_TICKS)) {
      push = undefined
      rest = REST_TICKS
    }
    if (push) {
      push.ticks++
      return push.dir
    }
    if (rest > 0) {
      rest--
      return 0
    }
    if (cards.cursor === wanted) {
      wanted = undefined
      return 0
    }
    // The row is a ring: from the first card the last is one step to the left.
    const right = (wanted - cards.cursor + n) % n
    push = { from: cards.cursor, dir: right <= n - right ? 1 : -1, ticks: 1 }
    return push.dir
  }

  return {
    pick(index) {
      if (Number.isInteger(index) && index >= 0 && index < 0xff) queued = index
    },
    point(index) {
      if (Number.isInteger(index) && index >= 0) wanted = index
    },
    sample() {
      const cmd = src.sample()
      if (queued !== undefined) {
        cmd.draftPick = queued
        queued = wanted = undefined
      }
      const dir = step(cmd.moveX !== 0 || cmd.moveY !== 0)
      return dir ? { ...cmd, moveX: dir } : cmd
    },
  }
}
