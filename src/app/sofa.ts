// One sofa, one screen, and the one it follows has just been knocked down. The one
// beside them has not. "Hey, I'm still playing!" is what this file is about.
//
// It has no rule in it and the sim has never heard of it. It says whose picture it is.

import type { Entity } from '../game/entity'
import type { RenderView } from './session'

/** Out of it, for now or for good. */
const fallen = (e: Entity): boolean => !!e.dead || !!e.playerCtl?.downed

/** The friend who has the picture while `self` lies there: the first of those on this
 * screen (`here`, by slot) who are on their feet. Nobody, with `self` up, with nobody
 * left standing here, or with the run over: then the card may come. */
export const standInFor = (
  { entities, self, gameOver }: Pick<RenderView, 'entities' | 'self' | 'gameOver'>,
  here: ReadonlySet<number>,
): Entity | undefined => {
  if (gameOver || !self || !fallen(self)) return undefined
  const up = entities.filter((e) => e.playerCtl && e.id !== self.id && here.has(e.playerCtl.playerId) && !fallen(e))
  return up.sort((a, b) => a.playerCtl!.playerId - b.playerCtl!.playerId)[0]
}
