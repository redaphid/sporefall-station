// "P1 has the essence lab keycard." Whoever found it knows; everybody else went on
// opening lockers in six rooms, for a card that was already on its way to the door.
//
// Said once for each card and each new holder, on every screen where somebody reads it
// who has not got it. Read from the pick-ups every phone is told of, so nothing more
// goes over the wire.

import type { RenderView } from '../app/session'
import { itemName } from '../game/data/items'
import { playerLabel } from '../render/playerIdentity'
import { lowerFirst } from './sealHintModel'

type NewsView = Pick<RenderView, 'events' | 'entities' | 'self' | 'sofa' | 'floor' | 'runEpoch' | 'gameOver'>

export interface KeycardNews {
  /** Every frame, with the events since the last one. `free`: is there room to say
   * something? What there is no room for waits. */
  update(view: NewsView, free: boolean): string | undefined
}

const isKeycard = (itemId: string): boolean => itemId === 'keycard' || itemId.startsWith('keycard.')

export const createKeycardNews = (): KeycardNews => {
  let where = ''
  /** Who had each card last, by slot. */
  const holder = new Map<string, number>()
  /** Cards still to be told of. */
  let untold: string[] = []
  const forget = (): void => {
    holder.clear()
    untold = []
  }
  return {
    update(view, free) {
      const here = `${view.runEpoch}|${view.floor}`
      if (here !== where) {
        where = here
        forget()
      }
      const inRun = (slot: number) => view.entities.some((e) => e.playerCtl?.playerId === slot)
      for (const ev of view.events) {
        // Cards stay on their floor, and so does the news of them.
        if (ev.type === 'floorChange') forget()
        if (ev.type !== 'pickup' || !isKeycard(ev.itemId)) continue
        const slot = view.entities.find((e) => e.id === ev.byId)?.playerCtl?.playerId
        if (slot === undefined || holder.get(ev.itemId) === slot) continue
        holder.set(ev.itemId, slot)
        untold = untold.filter((card) => card !== ev.itemId)
        // Alone at this screen with the card in hand: nothing new. On a sofa the others read it.
        if (slot !== view.self?.playerCtl?.playerId || view.sofa?.length) untold.push(ev.itemId)
      }
      if (!free || view.gameOver) return undefined
      // Gone, and the card with them: no longer true.
      untold = untold.filter((card) => inRun(holder.get(card)!))
      const card = untold.shift()
      return card && `${playerLabel(holder.get(card)!)} has the ${lowerFirst(itemName(card))}`
    },
  }
}
