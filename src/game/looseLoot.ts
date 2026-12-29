import { floodLinked, stairReservedKeys } from './stairs'
import { isSolidTile } from './levelgen/level'
import type { World } from './world'

/**
 * Whoever left in a hurry did not hide the grenades in the toilet.
 *
 * Loot is strewn before the rooms are furnished, so about one piece in seven used
 * to end up inside a crate, a shelf or a bunk. The furniture is drawn over it. The
 * piece could be had by brushing against the thing, and nobody knew it was there.
 * Here each of them rolls out to the nearest open tile of the SAME room: past no
 * wall and no door, where a player can walk to, and not onto another piece.
 *
 * It draws no dice and moves no furniture. What lay in the open stays where it lay,
 * and so does a piece for which there is no such tile. Returns how many moved.
 */
export const rollLootOut = (w: World): number => {
  const W = w.level.w
  const keyOf = (at: { x: number; y: number }): number => Math.floor(at.y) * W + Math.floor(at.x)
  const doors = new Set<number>()
  const things = new Set<number>()
  const taken = new Set<number>(stairReservedKeys(w.level))
  taken.add(keyOf(w.level.spawn))
  taken.add(keyOf(w.level.exit))
  for (const e of w.entities) {
    if (e.dead) continue
    if (e.door) doors.add(keyOf(e.pos))
    else if (e.kind === 'interactable') things.add(keyOf(e.pos))
    else if (e.pickup) taken.add(keyOf(e.pos))
  }
  const hidden = w.entities.filter((e) => e.pickup && !e.dead && things.has(keyOf(e.pos)))
  if (hidden.length === 0) return 0
  const walkable = floodLinked(w.level, keyOf(w.level.spawn), (k) => things.has(k))

  const openTile = (from: number): number | undefined => {
    const seen = new Set([from])
    for (const k of seen) {
      for (const n of [k + W, k + 1, k - 1, k - W]) {
        if (seen.has(n) || doors.has(n) || isSolidTile(w.level, n % W, Math.floor(n / W))) continue
        if (walkable[n] && !things.has(n) && !taken.has(n)) return n
        seen.add(n)
      }
    }
    return undefined
  }

  let moved = 0
  for (const e of hidden) {
    const to = openTile(keyOf(e.pos))
    if (to === undefined) continue
    const at = { x: (to % W) + 0.5, y: Math.floor(to / W) + 0.5 }
    Object.assign(e.pos, at)
    Object.assign(e.prevPos, at)
    taken.add(to)
    moved++
  }
  return moved
}
