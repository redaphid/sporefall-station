// Toasts for world events that used to pass in silence: a door that will not
// shut, a wing going dark, growth dying off a hatch, a dispenser paying out.
// Pure text for the DOM toast in screens.ts, next to sealHintModel, which says
// why a sealed hatch refused a press.
//
// Everything is read off the events every peer receives, plus the entities near
// the player, so a guest reads the same text as the host.

import type { RenderView } from '../app/session'
import { forWhom, seatOf, seatsHere } from '../app/sofa'
import { itemName } from '../game/data/items'
import { OBJECTS } from '../game/data/objects'
import type { Entity } from '../game/entity'
import { INTERACT_RANGE } from '../game/systems/interaction'
import type { SimEvent } from '../game/types'
import { playerLabel } from '../render/playerIdentity'

/** Fewest sim ticks between two showings of one text (3 s at 30 tps), so
 * mashing the button on a blocked door doesn't spam. */
export const WORLD_HINT_COOLDOWN_TICKS = 90

/** A press reaches INTERACT_RANGE on the host; a guest's own position is a
 * prediction, so allow it some drift. */
const PRESS_RANGE = INTERACT_RANGE + 0.5
/** How far off a hatch opening by itself is still the player's business. */
const NEARBY = 8

type HintView = Pick<RenderView, 'tick' | 'events' | 'self' | 'entities' | 'sofa'>

const within = (a: Entity, b: Entity, range: number): boolean => Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y) <= range

/** The event names the body in the way, not who pressed, so everyone in reach of
 * the door is told. On a shared screen "you" would be any of them, so there whoever
 * stands in it is called by name. */
const blockedText = (door: Entity, blocker: Entity | undefined, seats: readonly Entity[], nameOf: (archetype: string) => string): string | undefined => {
  if (blocker && seats.some((e) => e.id === blocker.id)) return seats.length > 1 ? `Door blocked. ${playerLabel(seatOf(blocker))} is standing in it` : "Door blocked. You're standing in it"
  if (!seats.some((self) => within(door, self, PRESS_RANGE))) return undefined
  if (!blocker) return 'Door blocked. Something is standing in it'
  return `Door blocked. ${blocker.playerCtl ? 'A teammate' : nameOf(blocker.archetype)} is standing in it`
}

/** What a dispenser hands over, in words. */
export const payoutText = (gives: string, amount?: number): string => (gives === 'cash' ? `${amount ?? 25} scrip` : itemName(gives))

/** What one event says to whoever plays on this screen, if anything. */
const hintText = (ev: SimEvent, view: HintView, seats: readonly Entity[], nameOf: (archetype: string) => string): string | undefined => {
  const find = (id: number): Entity | undefined => view.entities.find((e) => e.id === id)
  switch (ev.type) {
    case 'doorBlocked': {
      const door = find(ev.entityId)
      return door && blockedText(door, find(ev.byId), seats, nameOf)
    }
    case 'powerCut':
      // The whole party pays for this one, so the whole party is told. The wing's
      // hatch answers a tick later, unless a blast has already opened it.
      return 'Power cut, alarm up'
    case 'bloom':
      return `The ${nameOf('sporeNode')} bloomed. Spores all around it`
    case 'sealOpen': {
      // The hatch is usually rooms away from the node that fed it.
      if (ev.via === 'node') return 'The growth died. Its hatch is open'
      if (ev.via === 'power') return 'Power cut, alarm up. Hatch unlocked'
      if (ev.via !== 'fire') return undefined // keycard and breach open in the player's face
      const door = find(ev.entityId)
      return door && seats.some((self) => within(door, self, NEARBY)) ? 'Fire ate the growth. The hatch is open' : undefined
    }
    case 'use': {
      const who = seats.find((e) => e.id === ev.byId)
      if (!who) return undefined
      const machine = find(ev.entityId)
      const gives = machine && OBJECTS[machine.archetype]?.use
      if (!gives) return undefined // a generator's use is its `powerCut`
      return forWhom(view, who, `${nameOf(machine.archetype)}: +${payoutText(gives.gives, gives.amount)}. That was the last of it`)
    }
    default:
      return undefined
  }
}

export interface WorldHint {
  /** The toast to show this frame, or undefined. */
  update(view: HintView): string | undefined
}

export const createWorldHint = (nameOf: (archetype: string) => string): WorldHint => {
  let lastEventTick = -1
  let shown: { text: string; tick: number } | undefined
  return {
    update(view) {
      if (view.tick === lastEventTick) return undefined
      lastEventTick = view.tick
      const seats = seatsHere(view)
      if (seats.length === 0) return undefined
      let text: string | undefined
      for (const ev of view.events) text = hintText(ev, view, seats, nameOf) ?? text
      if (!text) return undefined
      // A tick behind the last showing is a new run, which owes no cooldown.
      const since = shown ? view.tick - shown.tick : Infinity
      if (shown?.text === text && since >= 0 && since < WORLD_HINT_COOLDOWN_TICKS) return undefined
      shown = { text, tick: view.tick }
      return text
    },
  }
}
