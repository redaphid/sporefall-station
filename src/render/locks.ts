// Everybody on this screen who has, or could have, hands on a lock: a ring for each
// lock that is being worked, and one sign to each. pickModel.ts decides what one player
// is told; here it is settled who is heard, when two of them stand at one door.

import type { RenderView } from '../app/session'
import { perSeat, seatOf } from '../app/sofa'
import type { Entity } from '../game/entity'
import { hang, signFor, type UseSign } from '../ui/useSigns'
import { createPickTracker, type PickRing } from './pickModel'

export interface LockScene {
  rings: PickRing[]
  signs: UseSign[]
  /** Who is being told something about a lock, by slot. */
  told: ReadonlySet<number>
}

/** Hands at work go before a pick that broke, and that before "you could". */
const WORKING = 2
const BROKE = 1
const COULD = 0
/** The print of a pick that broke. */
const RED = 0xff8a7a

export interface Locks {
  /** `keyOf`: the button that does Use in that player's hands. */
  update(view: RenderView, keyOf: (slot: number) => string | undefined): LockScene
}

export const createLocks = (): Locks => {
  const trackers = perSeat(createPickTracker)
  return {
    update(view, keyOf) {
      const told = new Set<number>()
      const rings = new Map<number, PickRing>()
      const doors = new Map<number, { rank: number; signs: UseSign[] }>()
      const say = (who: Entity | undefined, rank: number, at: { doorId: number; x: number; y: number }, text: string, more: Partial<UseSign> = {}): void => {
        if (!who) return
        told.add(seatOf(who))
        const said = doors.get(at.doorId)
        if (said && rank < said.rank) return
        const signs = said?.rank === rank ? said.signs : []
        doors.set(at.doorId, { rank, signs })
        const tag = { id: at.doorId, x: at.x, y: at.y, text, acts: true, alpha: 1, below: who.pos.y < at.y + 0.4, self: who.pos, fallen: [] }
        hang(signs, { ...signFor(view, who, tag, rank === COULD ? keyOf(seatOf(who)) : undefined), ...more })
      }
      for (const [who, tracker] of trackers(view)) {
        const { ring, prompt, toast } = tracker.update({ ...view, self: who })
        if (ring) {
          // Two at one lock: the ring is how soon it opens, and that is the quicker one's.
          if (ring.progress > (rings.get(ring.doorId)?.progress ?? -1)) rings.set(ring.doorId, ring)
          say(who, WORKING, ring, 'Picking… stand still')
        }
        if (toast) say(who, BROKE, toast, toast.text, { ink: RED, alpha: Math.min(1, toast.life * 2) })
        if (prompt) say(who, COULD, prompt, prompt.text)
      }
      return { rings: [...rings.values()], signs: [...doors.values()].flatMap((d) => d.signs), told }
    },
  }
}
