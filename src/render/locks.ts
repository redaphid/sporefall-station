// Everybody on this screen who has, or could have, hands on a lock: a ring for each
// lock that is being worked, and one line of words over each. pickModel.ts decides what
// one player is told; here it is settled who is heard, when two of them stand at one door.

import type { RenderView } from '../app/session'
import { perSeat, seatOf } from '../app/sofa'
import { createPickTracker, type PickRing } from './pickModel'

export interface LockWords {
  doorId: number
  x: number
  y: number
  text: string
  /** A pick that broke: the same place, in red. */
  broke?: true
  alpha: number
}

export interface LockScene {
  rings: PickRing[]
  words: LockWords[]
  /** Who is being told something about a lock, by slot. */
  told: ReadonlySet<number>
}

/** Hands at work go before a pick that broke, and that before "you could". */
const WORKING = 2
const BROKE = 1
const COULD = 0

export const createLocks = (): { update(view: RenderView): LockScene } => {
  const trackers = perSeat(createPickTracker)
  return {
    update(view) {
      const told = new Set<number>()
      const rings = new Map<number, PickRing>()
      const words = new Map<number, { rank: number; line: LockWords }>()
      const say = (slot: number, rank: number, line: LockWords): void => {
        told.add(slot)
        if (rank > (words.get(line.doorId)?.rank ?? -1)) words.set(line.doorId, { rank, line })
      }
      for (const [who, tracker] of trackers(view)) {
        const { ring, prompt, toast } = tracker.update({ ...view, self: who })
        const slot = seatOf(who)
        if (ring) {
          // Two at one lock: the ring is how soon it opens, and that is the quicker one's.
          if (ring.progress > (rings.get(ring.doorId)?.progress ?? -1)) rings.set(ring.doorId, ring)
          say(slot, WORKING, { doorId: ring.doorId, x: ring.x, y: ring.y, text: 'Picking… stand still', alpha: 1 })
        }
        if (toast) say(slot, BROKE, { doorId: toast.doorId, x: toast.x, y: toast.y, text: toast.text, broke: true, alpha: Math.min(1, toast.life * 2) })
        if (prompt) say(slot, COULD, { ...prompt, alpha: 1 })
      }
      return { rings: [...rings.values()], words: [...words.values()].map((w) => w.line), told }
    },
  }
}
