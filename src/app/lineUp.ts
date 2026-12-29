// A picture for a friend holds fewer things than there are round about: who gets in?
//
// The nearest do, whatever moves or burns before what stands still. A busy room has more
// than a radio's budget within nine tiles, most of it furniture, and of nine creatures on
// a friend's screen they were told of eight.
//
// "Near" is a square, and a screen is not one. A shelf nine tiles up, which no phone shows,
// was told before the shut door eleven tiles along, which every phone does. The door was
// not drawn, and what is not drawn looks open.

import type { Entity, EntityKind } from '../game/entity'
import type { EntityId, Vec2 } from '../game/types'

/** They stay where they are, and hurt nobody. */
const STILL: ReadonlySet<EntityKind> = new Set(['interactable', 'door', 'pickup'])
export const isStill = (e: Entity): boolean => STILL.has(e.kind)
/** Whatever is not still counts as this much of its distance: ten tiles off, it is told
 * before a chair at five. */
const BITES = 0.4
/** And what the friend was told of last time as this much of that. Without it whoever
 * is last on the list goes and comes ten times a second, as the others walk about. */
const KNOWN = 0.8

/** What the longest and the tallest of phones show to each side and up and down, in tiles.
 * Every tablet and every laptop shows all of this, and more. The game lies on its side
 * also in a hand that does not. */
export const PHONE: Vec2 = { x: 15, y: 6.5 }

/** How far to each side, and up and down, a friend online is told of anything but the crew
 * and what they are all here for. No screen shows more. */
export const ONLINE_WINDOW: Vec2 = { x: 24, y: 16 }
export const within = (at: Vec2, eyes: Vec2, far: Vec2): boolean => Math.abs(at.x - eyes.x) < far.x && Math.abs(at.y - eyes.y) < far.y

/** Up to `room` of `about`, for somebody who stands at `eyes` and is shown `far` to each
 * side and up and down. The first are the last one would do without. */
export const lineUp = (about: readonly Entity[], eyes: Vec2, far: Vec2, told: ReadonlySet<EntityId>, room: number): Entity[] => {
  const line: { e: Entity; d: number; still: boolean; seen: boolean }[] = []
  for (const e of about) {
    if (!within(e.pos, eyes, far)) continue
    const x = Math.abs(e.pos.x - eyes.x)
    const y = Math.abs(e.pos.y - eyes.y)
    const still = isStill(e)
    line.push({ e, d: Math.max(x, y) * (still ? 1 : BITES) * (told.has(e.id) ? KNOWN : 1), still, seen: within(e.pos, eyes, PHONE) })
  }
  line.sort((a, b) => a.d - b.d || a.e.id - b.e.id)
  const [first, late] = [line.slice(0, room), line.slice(room)]
  // One goes in for one that steps back, and only furniture steps back that a phone does not
  // show. So on a larger screen, where both would be, there is no less to see than before.
  const back = first.filter((n) => n.still && !n.seen)
  return [...first.filter((n) => !back.includes(n)), ...late.filter((n) => n.seen), ...back].slice(0, room).map((n) => n.e)
}
