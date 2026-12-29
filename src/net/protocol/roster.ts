// The crew list. A snapshot says where a body stands, never whose it is or what
// it carries, so a guest used to see every teammate as "P0" and every hand but its
// own empty. These facts change a few times a run at most, so they ride their own
// reliable message, sent only when a line is new, and cost the snapshot nothing.
//
// Only the crew go down the stairs, and the next run counts its bodies from one again,
// so a list is good for one page (run and floor) and is thrown away with it.

import { NPCS } from '../../game/data/npcs'
import type { Entity, Loadout, WeaponMod } from '../../game/entity'
import { weaponStack } from '../../game/systems/inventory'
import type { EntityId } from '../../game/types'

/** One body: its id, the weapon in its hands, for a player its slot, and what has
 * been fitted to that weapon since it left the armoury. Nobody else has a slot. */
export type RosterLine = [id: number, weapon: string, slot?: number | null, mods?: WeaponMod[]]

/** Host → one client: the lines that are new since the last one it was sent. */
export interface RosterMsg {
  /** The run counter, as stamped on snapshots (u8). */
  epoch: number
  floor: number
  bodies: RosterLine[]
}

/** What this archetype carries unless told otherwise: its claws, its horns. */
const issued = (archetype: string): string | undefined => NPCS[archetype]?.weapon

/** What is fitted to the weapon in hand, in the order it was fitted. */
const fitted = (e: Entity): WeaponMod[] => (weaponStack(e)?.mods ?? []).filter((m) => m.stacks > 0).map(({ id, stacks }) => ({ id, stacks }))

/** The same facts on the guest's side, where `weaponStack` looks for them. */
const kitOf = ([, weapon, , mods]: RosterLine): Loadout =>
  mods?.length ? { inventory: [{ itemId: weapon, qty: 1, mods }], activeSlot: 0 } : { inventory: [], activeSlot: -1 }

/** The host's end, one per peer: remembers what that peer has been told. */
export const createRosterDesk = () => {
  const told = new Map<number, string>()
  let page = ''
  return {
    /** The peer may have lost anything: tell it everything again. */
    forget: (): void => {
      page = ''
    },
    /** What to send a peer that is being shown `bodies`, if anything is new. A
     * body with its archetype's own weapon, as issued, needs no line. `badge`: what a
     * body is called on the line (app/badges.ts). */
    news: (epoch: number, floor: number, bodies: readonly Entity[], badge = (id: EntityId): number => id): RosterMsg | undefined => {
      const run = epoch & 0xff
      if (page !== `${run}:${floor}`) {
        page = `${run}:${floor}`
        told.clear()
      }
      const lines: RosterLine[] = []
      for (const e of bodies) {
        if (!e.combat) continue
        const { weapon } = e.combat
        const mods = fitted(e)
        const now = weapon + mods.map((m) => `+${m.id}*${m.stacks}`).join('')
        // By badge: whoever is given a dead one's is told of, unless they carry the same.
        const id = badge(e.id)
        if ((told.get(id) ?? issued(e.archetype)) === now) continue
        told.set(id, now)
        const line: RosterLine = e.playerCtl ? [id, weapon, e.playerCtl.playerId] : [id, weapon]
        lines.push(mods.length > 0 ? [id, weapon, line[2] ?? null, mods] : line)
      }
      return lines.length > 0 ? { epoch: run, floor, bodies: lines } : undefined
    },
  }
}

/** The guest's end: the list as heard so far, for the page it is on. */
export const createRoster = () => {
  const lines = new Map<number, { line: RosterLine; kit: Loadout }>()
  let page = ''
  return {
    clear: (): void => {
      page = ''
      lines.clear()
    },
    hear: (msg: RosterMsg): void => {
      const next = `${msg.epoch}:${msg.floor}`
      if (page !== next) lines.clear()
      page = next
      for (const line of msg.bodies) lines.set(line[0], { line, kit: kitOf(line) })
    },
    /** Hand a mirrored body its weapon, what is fitted to it, and its slot. `self`
     * keeps the weapon its own inventory message gives it, which can be the newer
     * of the two. A heap of scrip with a dead one's badge does not get their knife. */
    dress: (e: Entity, epoch: number, floor: number, self: boolean): void => {
      if (e.kind !== 'npc' && e.kind !== 'player') return
      const { line, kit } = (page === `${epoch}:${floor}` && lines.get(e.id)) || {}
      if (e.playerCtl && typeof line?.[2] === 'number') e.playerCtl.playerId = line[2]
      if (self) return
      if (kit) e.loadout = kit
      else if (e.loadout && e.loadout.inventory.length > 0) e.loadout = { inventory: [], activeSlot: -1 }
      const weapon = line?.[1] ?? issued(e.archetype)
      if (weapon === undefined) return
      if (e.combat) e.combat.weapon = weapon
      else e.combat = { weapon, cooldown: 0 }
    },
  }
}
