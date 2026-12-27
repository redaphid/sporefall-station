// The toast a sealed hatch gives the player who presses it, or walks into it,
// without its key: what opens it, and that a breach always does. Pure text for
// the DOM toast in screens.ts, rate-limited so leaning on the door or mashing
// the button doesn't spam.
//
// The press reaches every peer as a `sealDenied` event. The walk-in is read off
// the door entity. The wire sends a door's seal kind but not which key it wants,
// so a joiner is told "the keycard" without its wing. Where the key went is the
// host's to say (game/sealKeys.ts).

import type { RenderView } from '../app/session'
import { forWhom, perSeat } from '../app/sofa'
import { itemName } from '../game/data/items'
import type { Entity } from '../game/entity'
import type { KeyFate } from '../game/sealKeys'
import { SPECIAL_NAME } from '../game/player'
import { hasKeycard } from '../game/systems/interaction'
import type { SimEvent } from '../game/types'

export type SealKind = Extract<SimEvent, { type: 'sealDenied' }>['sealKind']

/** Fewest sim ticks between two seal hints (3 s at 30 tps). */
export const SEAL_HINT_COOLDOWN_TICKS = 90

export const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1)

/** What opens each seal, besides a breach. The keycard step names the card the
 * way the hotbar will once it is picked up. */
const KEY_STEP: Record<SealKind, (nameOf: (archetype: string) => string, keyId?: string) => string> = {
  keycard: (_nameOf, keyId) => `Sealed. Find the ${keyId ? lowerFirst(itemName(keyId)) : 'keycard'}`,
  power: (nameOf) => `Sealed. Hack or shoot the ${nameOf('generator')}`,
  overgrown: (nameOf) => `Overgrown. Kill its ${nameOf('sporeNode')}`,
}

/** Names the special, not "a grenade": only the special's blast breaches a
 * door (combat.detonate); a thrown Grenade item's blast does not. */
export const sealHintText = (kind: SealKind, nameOf: (archetype: string) => string, keyId?: string, key?: KeyFate): string => {
  const card = keyId ? lowerFirst(itemName(keyId)) : 'keycard'
  if (key === 'gone') return `Sealed, and its ${card} is gone. Blast it with your ${SPECIAL_NAME} special`
  const step = key === 'held' ? `Sealed. A teammate has the ${card}` : KEY_STEP[kind](nameOf, keyId)
  // After "shoot the Generator", "it" would be the Generator.
  return `${step}, or blast ${kind === 'power' ? 'the hatch' : 'it'} with your ${SPECIAL_NAME} special`
}

/** The seal on a shut door, if it has one. A plain lock is not a seal. */
export const sealOf = (d: Entity): SealKind | undefined => {
  if (!d.door || d.door.open) return undefined
  if (d.door.overgrown) return 'overgrown'
  if (!d.door.locked) return undefined
  return d.door.sealKind === 'keycard' || d.door.sealKind === 'power' ? d.door.sealKind : undefined
}

/** Slack on contact: a body pushing into a shut door stops flush against it. */
const TOUCH_SLACK = 0.05

/** The sealed door `self` is pressed against and can't open, if any. */
const sealedDoorTouched = (entities: readonly Entity[], self: Entity): Entity | undefined =>
  entities.find((d) => {
    const kind = sealOf(d)
    if (!kind || (kind === 'keycard' && hasKeycard(self, d.door!.keyId))) return false
    const tx = Math.floor(d.pos.x)
    const ty = Math.floor(d.pos.y)
    const nx = Math.max(tx, Math.min(tx + 1, self.pos.x))
    const ny = Math.max(ty, Math.min(ty + 1, self.pos.y))
    return Math.hypot(self.pos.x - nx, self.pos.y - ny) <= self.radius + TOUCH_SLACK
  })

export interface SealHint {
  /** The toast to show this frame, or undefined. */
  update(view: SealView): string | undefined
}

type SealView = Pick<RenderView, 'tick' | 'events' | 'self' | 'entities' | 'sealKeys' | 'sofa'>

/** On a shared screen everybody's presses count, and the line says whose it was. What
 * one of them has just been told, all of them have read. */
export const createSealHint = (nameOf: (archetype: string) => string): SealHint => {
  const hints = perSeat(() => createSeatHint(nameOf))
  let said: { text: string; tick: number } | undefined
  return {
    update(view) {
      let line: string | undefined
      for (const [who, hint] of hints(view)) {
        const text = hint.update({ ...view, self: who })
        if (!text) continue
        const since = said?.text === text ? view.tick - said.tick : -1
        if (since >= 0 && since < SEAL_HINT_COOLDOWN_TICKS) continue
        said = { text, tick: view.tick }
        line = forWhom(view, who, text)
      }
      return line
    },
  }
}

const createSeatHint = (nameOf: (archetype: string) => string): SealHint => {
  let lastEventTick = -1
  let shownAt = -Infinity
  let leaningOn: number | undefined
  return {
    update(view) {
      const self = view.self
      if (!self) return undefined
      let kind: SealKind | undefined
      let sealedDoor: Entity | undefined
      if (view.tick !== lastEventTick) {
        lastEventTick = view.tick
        for (const ev of view.events) {
          if (ev.type !== 'sealDenied' || ev.byId !== self.id) continue
          kind = ev.sealKind
          sealedDoor = view.entities.find((e) => e.id === ev.entityId)
        }
      }
      // Walking into the door hints once on contact, not every frame of leaning.
      const door = sealedDoorTouched(view.entities, self)
      if (door && door.id !== leaningOn && !kind) {
        kind = sealOf(door)
        sealedDoor = door
      }
      leaningOn = door?.id
      // A tick behind the last hint is a new run, which owes no cooldown.
      const since = view.tick - shownAt
      if (!kind || (since >= 0 && since < SEAL_HINT_COOLDOWN_TICKS)) return undefined
      shownAt = view.tick
      return sealHintText(kind, nameOf, sealedDoor?.door?.keyId, sealedDoor && view.sealKeys?.[sealedDoor.id])
    },
  }
}
