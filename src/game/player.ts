import { WEAPONS } from './data/items'
import { makeEntity, SPAWN_GRACE_TICKS, type Entity, type Loadout } from './entity'
import { strikeOut } from './out'
import { addEntity, type World } from './world'
import { cos, sin } from './simTrig'

// ---- Player defaults ------------------------------------------------------
// There is no class system: every player IS this. HP/speed/loadout/special are
// plain constants consumed by spawnPlayer and the combat/interaction systems.

export const PLAYER_HP = 120
export const PLAYER_SPEED = 4.5
export const PLAYER_START_WEAPON = 'rivetDriver'
/** Players swing melee weapons harder than NPCs do. */
export const PLAYER_MELEE_MULT = 1.25
/** HUD/touch label for the special (the grenade lob). */
export const SPECIAL_NAME = 'Grenade'
export const SPECIAL_COOLDOWN_TICKS = 8 * 30

const GRENADE_FUSE_TICKS = 24

/** The player's special: a lobbed grenade — slow projectile that explodes on
 * fuse or impact. Host-authoritative; mutates the world and emits events only. */
export const throwGrenade = (w: World, self: Entity): boolean => {
  const e = makeEntity('projectile', 'grenade', self.pos.x, self.pos.y, 0.15)
  e.facing = self.facing
  e.vel.x = cos(self.facing) * 7
  e.vel.y = sin(self.facing) * 7
  e.projectile = {
    ownerId: self.id,
    damage: 0,
    ttl: GRENADE_FUSE_TICKS,
    explode: { radius: 1.8, damage: 40 },
  }
  addEntity(w, e)
  return true
}

/** Build the starter weapon as a real slotted ItemStack so it behaves like any
 * picked-up weapon: it carries durability in `qty` and can hold weapon-mods on
 * its `mods` list (the fire site + mod pickups read it via `weaponStack`).
 * There is no ammo, so a ranged starter slots at a flat 1 — the stack exists to
 * give mods a home, not to count rounds. A melee starter slots at its
 * durability. Innate fists (no durability) stay UNSLOTTED — bare hands with no
 * mod list, resolving vanilla — so the inventory is empty and activeSlot -1. */
export const starterLoadout = (startWeapon: string): Loadout => {
  const def = WEAPONS[startWeapon]
  if (def?.kind === 'ranged') return { inventory: [{ itemId: startWeapon, qty: 1 }], activeSlot: 0 }
  if (def?.durability !== undefined) return { inventory: [{ itemId: startWeapon, qty: def.durability }], activeSlot: 0 }
  return { inventory: [], activeSlot: -1 }
}

/** A player as the station first sees them: the starting gun, no scrip, not a scratch. */
export const playerBody = (playerId: number, x: number, y: number): Entity => {
  const e = makeEntity('player', 'player', x, y)
  e.speed = PLAYER_SPEED
  // Spawn grace: brief invulnerability so landing next to a hostile (or a
  // wandering patrol crossing the spawn) can never delete a player before
  // their first input registers. See SPAWN_GRACE_TICKS.
  e.health = { hp: PLAYER_HP, max: PLAYER_HP, iframes: SPAWN_GRACE_TICKS }
  e.combat = { weapon: PLAYER_START_WEAPON, cooldown: 0 }
  e.status = { stun: 0, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 }
  // The loadout is the SHARED equipment component (players and NPCs alike carry
  // one); playerCtl now holds only player-specific concerns.
  e.loadout = starterLoadout(PLAYER_START_WEAPON)
  e.playerCtl = {
    playerId,
    abilityCooldown: 0,
    cash: 0,
    misdeedUntilTick: 0,
  }
  return e
}

export const spawnPlayer = (w: World, playerId: number, x: number, y: number): Entity => {
  strikeOut(w, (o) => o.playerId === playerId) // whoever had this chair is not coming back to it
  return addEntity(w, playerBody(playerId, x, y))
}
