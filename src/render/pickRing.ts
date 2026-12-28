import type { Graphics } from 'pixi.js'
import { TILE_PX } from './art'
import type { PickRing } from './pickModel'

/** The ring round a lock while it is worked: a dark track, and over it an arc that
 * fills clockwise from the top. */
const drawPickRing = (g: Graphics, ring: PickRing): void => {
  const x = ring.x * TILE_PX
  const y = ring.y * TILE_PX
  const r = TILE_PX * 0.62
  g.circle(x, y, r).stroke({ color: 0x000000, width: 5, alpha: 0.45 })
  // Stroking the track leaves the pen at the map's own corner: lift it, or the arc
  // drags a line across the whole floor to get here.
  g.moveTo(x, y - r)
    .arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + ring.progress * Math.PI * 2)
    .stroke({ color: 0xffe28a, width: 3, alpha: 0.95 })
}

/** One for each lock at work, and none for any that was. */
export const drawPickRings = (g: Graphics, rings: readonly PickRing[]): void => {
  g.clear()
  for (const ring of rings) drawPickRing(g, ring)
}
