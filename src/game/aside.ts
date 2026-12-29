// Bo has gone home, and taken her controller. Her body does not stand about in the
// corridor for the hounds: it is set aside, whole, until somebody picks her up again.
//
// Set aside is not dead and not down, and nobody waits for it. It is not in the world at
// all, only in the save. The keycards stay with whoever plays on, for the doors are here.

import { itemClass } from './data/items'
import { SPAWN_GRACE_TICKS, type Entity, type ItemStack } from './entity'
import { vlen } from './simMath'
import { bodySpawnPoint } from './spawnPlacement'
import type { World } from './world'

const isCard = ({ itemId }: ItemStack): boolean => itemClass(itemId) === 'key' && itemId !== 'canister'

/** Take this player's body out of the world for as long as nobody holds it. `keeper` has
 * their keycards from now on. */
export const setAside = (w: World, body: Entity, keeper: Entity): void => {
  w.entities = w.entities.filter((e) => e !== body)
  w.byId.delete(body.id)
  const ld = body.loadout
  if (ld?.inventory.some(isCard)) {
    const held = ld.inventory[ld.activeSlot]
    ;(keeper.loadout ??= { inventory: [], activeSlot: -1 }).inventory.push(...ld.inventory.filter(isCard))
    ld.inventory = ld.inventory.filter((s) => !isCard(s))
    ld.activeSlot = held ? ld.inventory.indexOf(held) : -1
  }
  ;(w.aside ??= []).push(body)
}

/** Somebody holds them again: here they are beside `mate`, as they were. False if nobody
 * by that number was set aside. */
export const comeIn = (w: World, playerId: number, mate: Entity): boolean => {
  const body = w.aside?.find((e) => e.playerCtl!.playerId === playerId)
  if (!body) return false
  const left = w.aside!.filter((e) => e !== body)
  if (left.length) w.aside = left
  else delete w.aside
  const taken = (x: number, y: number): boolean => w.entities.some((e) => !e.projectile && !e.pickup && vlen(e.pos.x - x, e.pos.y - y) < e.radius + body.radius)
  const at = bodySpawnPoint(w.level, mate.pos.x, mate.pos.y, body.radius, taken) ?? mate.pos
  body.pos = { x: at.x, y: at.y }
  body.prevPos = { ...body.pos }
  body.vel = { x: 0, y: 0 }
  body.intent = { x: 0, y: 0 }
  delete body.stairLock
  delete body.playerCtl!.channel // the lock they were at is somewhere else
  if (body.health) body.health.iframes = Math.max(body.health.iframes, SPAWN_GRACE_TICKS)
  w.entities.push(body)
  w.byId.set(body.id, body)
  return true
}
