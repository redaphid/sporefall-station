// The crew list. A snapshot says where a body stands, never whose it is or what
// it carries, so a guest used to see every teammate as "P0" and every hand but its
// own empty. Both facts change a few times a run at most, so they ride their own
// reliable message, sent only when a line is new, and cost the snapshot nothing.
//
// Entity ids are handed out again on the next floor, so a list is good for one
// page (run and floor) and is thrown away with it.

import { NPCS } from '../../game/data/npcs'
import type { Entity } from '../../game/entity'

/** One body: its id, the weapon in its hands and, for a player, its slot. */
export type RosterLine = [id: number, weapon: string, slot?: number]

/** Host → one client: the lines that are new since the last one it was sent. */
export interface RosterMsg {
  /** The run counter, as stamped on snapshots (u8). */
  epoch: number
  floor: number
  bodies: RosterLine[]
}

/** What this archetype carries unless told otherwise: its claws, its horns. */
const issued = (archetype: string): string | undefined => NPCS[archetype]?.weapon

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
     * body with its archetype's own weapon needs no line. */
    news: (epoch: number, floor: number, bodies: readonly Entity[]): RosterMsg | undefined => {
      const run = epoch & 0xff
      if (page !== `${run}:${floor}`) {
        page = `${run}:${floor}`
        told.clear()
      }
      const lines: RosterLine[] = []
      for (const e of bodies) {
        if (!e.combat) continue
        const { weapon } = e.combat
        if ((told.get(e.id) ?? issued(e.archetype)) === weapon) continue
        told.set(e.id, weapon)
        lines.push(e.playerCtl ? [e.id, weapon, e.playerCtl.playerId] : [e.id, weapon])
      }
      return lines.length > 0 ? { epoch: run, floor, bodies: lines } : undefined
    },
  }
}

/** The guest's end: the list as heard so far, for the page it is on. */
export const createRoster = () => {
  const lines = new Map<number, RosterLine>()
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
      for (const line of msg.bodies) lines.set(line[0], line)
    },
    /** Hand a mirrored body its weapon and its slot. `self` keeps the weapon its
     * own inventory message gives it, which can be the newer of the two. */
    dress: (e: Entity, epoch: number, floor: number, self: boolean): void => {
      const line = page === `${epoch}:${floor}` ? lines.get(e.id) : undefined
      if (e.playerCtl && line?.[2] !== undefined) e.playerCtl.playerId = line[2]
      const weapon = line?.[1] ?? issued(e.archetype)
      if (self || weapon === undefined) return
      if (e.combat) e.combat.weapon = weapon
      else e.combat = { weapon, cooldown: 0 }
    },
  }
}
