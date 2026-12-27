// One sofa, one screen, and the one it follows has just been knocked down. The one
// beside them has not. "Hey, I'm still playing!" is what this file is about.
//
// It has no rule in it and the sim has never heard of it. It says whose picture it is.

import type { Entity } from '../game/entity'
import { playerLabel } from '../render/playerIdentity'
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

/** Who sits here, as far as a line of text cares. */
export type Seated = Pick<RenderView, 'entities' | 'self' | 'sofa'>

/** Who else plays on this very screen and has a body in the run, by slot. */
const besideMe = ({ entities, self, sofa = [] }: Seated): Entity[] =>
  entities
    .filter((e) => e.id !== self?.id && e.playerCtl && sofa.includes(e.playerCtl.playerId))
    .sort((a, b) => seatOf(a) - seatOf(b))

/** Everybody here: whoever the screen follows, then the others. */
export const seatsHere = (view: Seated): Entity[] => [...(view.self ? [view.self] : []), ...besideMe(view)]

export const seatOf = (e: Entity | undefined): number => e?.playerCtl?.playerId ?? -1

/** One of a thing for each seat, kept for as long as somebody sits in it. The first is
 * the screen's own, and is there before anybody has sat down. */
export const perSeat = <T>(make: () => T): ((view: Seated) => (readonly [Entity | undefined, T])[]) => {
  const own = make()
  let kept = new Map<number, T>()
  return (view) => {
    const now = besideMe(view).map((e) => [e, kept.get(seatOf(e)) ?? make()] as const)
    kept = new Map(now.map(([e, thing]) => [seatOf(e), thing]))
    return [[view.self, own], ...now]
  }
}

/** A line that all of them read says whose it is. Alone it goes without saying. */
export const forWhom = ({ sofa }: Seated, e: Entity | undefined, text: string): string => (sofa?.length ? `${playerLabel(seatOf(e))} · ${text}` : text)
