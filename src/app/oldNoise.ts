// What the phone says when it comes out of the pocket.
//
// Bram answers a message from his sister, and the station goes on without him: his phone
// draws nothing, but it reads every letter. Twenty seconds later he looks up, and it used
// to tell him all of it in one breath: sixty hits, four deaths and a grenade, at the full
// strength of each, in a room where Odile was already picking up the shells.
//
// So whoever looks up sees the room before they hear it. What was said still counts, and is
// told: the doors are shut, the Alpha has been met, somebody has the keycard. What only
// made a noise is over.

import { SIM_RATE, type SimEvent } from '../game/types'

/** So long without a tick, and the page was out of sight. */
export const AWAY_MS = 1500
/** A phone that was fast asleep has its letters still to read, all at once. */
export const SETTLE_MS = 700

const isCard = (itemId: string): boolean => itemId === 'keycard' || itemId.startsWith('keycard.')

/** How long it goes on, in ms, for what is over by itself: a spark, a thud, a shell in the
 * air, a cord between two creatures. Undefined for whatever stays true. */
const lasts = (ev: SimEvent): number | undefined => {
  switch (ev.type) {
    case 'hit':
    case 'shock':
    case 'death':
    case 'explosion':
    case 'shatter':
    case 'steam':
    case 'burnDoused':
    case 'heal':
    case 'lifesteal':
    case 'roll':
    case 'windup':
    case 'doorToggle':
    case 'doorBreach':
    case 'ventSwarm':
    case 'ambush':
      return 0
    case 'pickup':
      return isCard(ev.itemId) ? undefined : 0
    case 'lob':
    case 'tether':
      return (ev.ticks * 1000) / SIM_RATE
    case 'sapperCharge':
      return (ev.fuse * 1000) / SIM_RATE
    default:
      return undefined
  }
}

/** What was done to their own body. */
const toThem = (ev: SimEvent, self: number | undefined): boolean =>
  ((ev.type === 'hit' || ev.type === 'shock') && ev.targetId === self) || (ev.type === 'death' && ev.entityId === self)

export interface NewsBox {
  /** Read at `now`. */
  hear(ev: SimEvent, now: number): void
  /** They look again, at `now`, after having been away. */
  back(now: number): void
  /** All that a picture drawn at `now` has to tell, once. `missed`: what was done to
   * them (`self`) while they looked elsewhere. It makes no noise any more, and yet they
   * will want to know what got them (ui/whatGotYou.ts). */
  tell(now: number, self?: number): { events: SimEvent[]; missed: SimEvent[] }
}

export const createNewsBox = (): NewsBox => {
  let box: { ev: SimEvent; at: number }[] = []
  let settled = -Infinity
  return {
    hear(ev, at) {
      box.push({ ev, at })
    },
    back(now) {
      settled = now + SETTLE_MS
    },
    tell(now, self) {
      const events: SimEvent[] = []
      const missed: SimEvent[] = []
      for (const { ev, at } of box) {
        if (now >= settled || now - at < (lasts(ev) ?? Infinity)) events.push(ev)
        else if (toThem(ev, self)) missed.push(ev)
      }
      box = []
      return { events, missed }
    },
  }
}
