// "Who was that?" says Odile. Something far off has stopped, in the middle of a word.
//
// Whoever dies for good is swept off the deck in the very tick that says so (world.ts,
// sweepDead). So the news of it speaks of somebody who is not there any more, and whoever
// asks the news whose body it was gets no answer: the last blow is not felt, and a friend's
// last fall makes no sound. This remembers the players until their death has been told.

import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'

/** Everybody the events of this frame can speak of. Every frame, in order. */
export const createWhoWas = (): ((view: Pick<RenderView, 'entities' | 'events' | 'runEpoch'>) => RenderView['entities']) => {
  let run: number | undefined
  /** Players, by id: those who are here, and those of whom it has not been said yet. A
   * friend's phone may lose sight of them a picture before it hears why. */
  const known = new Map<number, Entity>()
  return ({ entities, events, runEpoch }) => {
    if (runEpoch !== run) known.clear()
    run = runEpoch
    for (const e of entities) if (e.playerCtl) known.set(e.id, e)
    const here = new Set(entities)
    const gone = events.flatMap((ev) => {
      const e = ev.type === 'death' ? known.get(ev.entityId) : undefined
      return e && !here.has(e) && known.delete(e.id) ? [e] : []
    })
    return gone.length > 0 ? [...entities, ...gone] : entities
  }
}
