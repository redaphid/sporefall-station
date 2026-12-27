// Five halls away somebody kicks a barrel. It is news to them, and nothing to you.
//
// How much of what happens out there gets through to whoever holds this phone: all
// of it on the glass, less and less over one more screen past each edge, and then
// nothing. The picture is the measure and not a number of tiles, so a television
// that shows half the deck is moved by half the deck.

import type { RenderView } from '../app/session'
import type { SimEvent } from '../game/types'
import { TILE_PX } from './art'

/** What the picture shows, in world px (Camera.viewRect). */
export interface Glass {
  x: number
  y: number
  w: number
  h: number
}

/** From 1, on the glass, to 0, for a place in tiles. `reach`: how far the thing itself
 * goes, as a blast does. Before the first picture there is no glass, and all counts. */
export const nearness = (glass: Glass, tx: number, ty: number, reach = 0): number => {
  if (!(glass.w > 0 && glass.h > 0)) return 1
  const past = (at: number, from: number, long: number): number => Math.max(0, from - (at + reach) * TILE_PX, (at - reach) * TILE_PX - from - long) / long
  const off = Math.max(past(tx, glass.x, glass.w), past(ty, glass.y, glass.h))
  return off < 1 ? 1 - off : 0 // a place that is no number is no place
}

/** Whether somebody sits at this very screen. */
export const oursIn = ({ self, sofa, entities }: Pick<RenderView, 'self' | 'sofa' | 'entities'>) => (id: number | undefined): boolean => {
  if (id === undefined) return false
  const slot = sofa?.length ? entities.find((e) => e.id === id)?.playerCtl?.playerId : undefined
  return id === self?.id || (slot !== undefined && sofa!.includes(slot))
}

/** How much of an event is for this screen to feel. What happens to somebody who sits
 * at it always is, wherever the camera went; and another storey is another world. */
export const feltBy = (view: Pick<RenderView, 'self' | 'sofa' | 'entities'>, glass: Glass, onStorey: (x: number) => boolean) => {
  const ours = oursIn(view)
  return (ev: SimEvent): number => {
    if (!('x' in ev) || ours('targetId' in ev ? ev.targetId : 'entityId' in ev ? ev.entityId : undefined)) return 1
    return onStorey(ev.x) ? nearness(glass, ev.x, ev.y, 'radius' in ev ? ev.radius : 0) : 0
  }
}
