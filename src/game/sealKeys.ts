// Where the card to each keycard hatch went, when it is no longer lying about for
// anyone to find. The host knows; a friend sees no further than their own rooms,
// so the host tells them, and both read the same words off the same door.
//
// The other seals have nothing to lose. Break a generator and the power is cut,
// and growth dies with its Spore Node.

import type { Entity } from './entity'
import { hasKeycard } from './systems/interaction'
import type { EntityId } from './types'

/** `held`: a player carries it. `gone`: nobody has it and it lies nowhere, so only a blast
 * is left. The dead leave theirs where they fell (out.ts). */
export type KeyFate = 'held' | 'gone'

/** By door id. A door whose card is where the station put it has no entry. */
export type SealKeys = Readonly<Record<EntityId, KeyFate>>

const fateOf = ({ door }: Entity, entities: readonly Entity[]): KeyFate | undefined => {
  if (door?.sealKind !== 'keycard' || !door.locked || door.overgrown) return undefined
  const { keyId } = door
  if (entities.some((e) => !e.dead && hasKeycard(e, keyId))) return 'held'
  return entities.some((e) => !!e.pickup && !e.dead && (keyId === undefined || e.pickup.itemId === keyId)) ? undefined : 'gone'
}

/** The one card this floor was cut, by its full id: a friend's phone sees only that a hatch
 * wants a card and that a card lies there. Undefined when there is none, and when a crafted
 * floor has several, for then nobody could say which of them is meant. */
export const floorCard = (entities: readonly Entity[]): string | undefined => {
  let card: string | undefined
  for (const { door, pickup } of entities) {
    const id = door?.keyId ?? (pickup?.itemId.startsWith('keycard.') ? pickup.itemId : undefined)
    if (id === undefined || id === card) continue
    if (card !== undefined) return undefined
    card = id
  }
  return card
}

/** Undefined while every card is where the station put it, which is most of a run.
 * `badge`: what a door is called to whoever is told (app/badges.ts). */
export const sealKeys = (entities: readonly Entity[], badge = (id: EntityId): number => id): SealKeys | undefined => {
  let keys: Record<EntityId, KeyFate> | undefined
  for (const d of entities) {
    const fate = fateOf(d, entities)
    if (fate) (keys ??= {})[badge(d.id)] = fate
  }
  return keys
}
