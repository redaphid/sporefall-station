// WHO COUNTS AS COMPANY, for the weapon in a player's hand (roomClear.ts).
//
// The rule is what the player can see for themselves, so a drawn gun never
// tells them anything new. A body counts when all three hold:
//
//  - It is on this device's screen, and not lost in a brownout's dark.
//  - The wielder has a clear line to it: no wall, no shut door. The camera looks
//    into every room at once; the character does not.
//  - It is openly hostile: a kind that attacks on sight. Anything that keeps its
//    temper to itself counts only while it is coming for a player: a warden, a
//    settler, an inert robot, a pod or a lurker lying still. Drawing on one of
//    those sooner would give it away. A bunk sleeper looks like any mutant, so
//    it is met like any mutant; NOT drawing would say it is asleep.
//
// A round in flight in the same view counts too, whoever fired it.
//
// Read-only over the entities and the event log. A co-op guest's entities carry
// no `ai`, so there the hunters are kept from the sim's own `aiGoal` events.

import type { TickEvents } from '../app/eventLog'
import { NPCS } from '../game/data/npcs'
import type { Entity } from '../game/entity'
import { hasLineOfSight } from '../game/los'
import type { Level } from '../game/levelgen/level'
import type { EntityId } from '../game/types'
import { TILE_PX } from './art'
import { DARK_ALPHA } from './complexLook'
import { lampDarkness } from './modifierLook'

/** What the screen showed last frame. */
export interface Sight {
  /** Camera.viewRect: world px, with a tile of margin all round. */
  view: { x: number; y: number; w: number; h: number }
  /** The lamps are out: only what stands near a player is lit. */
  brownout: boolean
}

/** Attacks on sight, and looks it. */
export const openlyHostile = (archetype: string): boolean => {
  const def = NPCS[archetype]
  return def?.hostility === 'always' && !def.dormant && !def.wakeOn?.includes('power-cut')
}

const HUNTING = new Set(['battle', 'pursue'])

/** A blow landing this near a player is theirs or meant for them, tiles. A guest
 * cannot see a swing (its bodies carry no cooldown), only what it does. */
const ARMS_REACH = 2

interface Sighting {
  x: number
  y: number
}

export class ThreatField {
  private was = new Map<EntityId, Sighting>()
  private now = new Map<EntityId, Sighting>()
  /** Quiet bodies the event log says are after a player. */
  private readonly hunters = new Set<EntityId>()
  private readonly died = new Map<EntityId, number>()
  private blows: { x: number; y: number; tick: number }[] = []
  private prev = -1
  private tick = -1
  private level?: Level
  private doors = new Set<number>()

  /** Take in the frame at `tick`; `last` is the tick of the one before, or -1
   * after a scene cut, when nothing carries over. */
  observe(
    entities: readonly Entity[],
    tick: number,
    last: number,
    eventLog: readonly TickEvents[],
    level: Level | undefined,
    sight: Sight | undefined,
  ): void {
    if (tick === last && tick === this.tick) return // a second frame of the same tick
    const prev = last === this.tick ? last : -1
    if (prev < 0) this.hunters.clear()
    this.was = prev < 0 ? new Map() : this.now
    this.now = new Map()
    this.prev = prev
    this.tick = tick
    this.level = level
    this.doors.clear()
    const players = entities.filter((e) => e.playerCtl !== undefined && !e.dead)
    const ours = new Set(players.map((p) => p.id))
    this.readEvents(eventLog, ours)

    const present = new Set<EntityId>()
    for (const e of entities) {
      if (e.dead) continue
      present.add(e.id)
      if (e.door && !e.door.open && level) this.doors.add(Math.floor(e.pos.y) * level.w + Math.floor(e.pos.x))
      if (this.threatens(e, ours) && onScreen(e, sight, players)) this.now.set(e.id, { x: e.pos.x, y: e.pos.y })
    }
    // Ids are recycled: a body that left takes its grudge with it.
    for (const id of this.hunters) if (!present.has(id)) this.hunters.delete(id)
  }

  private readEvents(eventLog: readonly TickEvents[], ours: ReadonlySet<EntityId>): void {
    this.died.clear()
    this.blows = []
    for (const { tick, events } of eventLog) {
      if (tick <= this.prev || tick > this.tick) continue
      for (const ev of events) {
        if (ev.type === 'death' || ev.type === 'dissolve') this.died.set(ev.entityId, tick)
        else if (ev.type === 'hit') this.blows.push({ x: ev.x, y: ev.y, tick })
        else if (ev.type === 'aiGoal') {
          if (HUNTING.has(ev.goal) && ev.targetId !== undefined && ours.has(ev.targetId)) this.hunters.add(ev.entityId)
          else this.hunters.delete(ev.entityId)
        }
      }
    }
  }

  private threatens(e: Entity, ours: ReadonlySet<EntityId>): boolean {
    if (e.kind === 'projectile') return true
    if (NPCS[e.archetype] === undefined || (e.status?.sleep ?? 0) > 0) return false
    if (openlyHostile(e.archetype)) return true
    if (e.ai) return e.ai.mode === 'aggro' && e.ai.targetId !== undefined && ours.has(e.ai.targetId)
    return this.hunters.has(e.id)
  }

  /** Did a body at (x, y) have company at `tick`, one of those since the last
   * frame? Bodies between two frames are taken to have walked straight. */
  near(x: number, y: number, tick: number): boolean {
    if (this.blows.some((b) => b.tick === tick && Math.hypot(b.x - x, b.y - y) <= ARMS_REACH)) return true
    const k = this.tick > this.prev ? (tick - this.prev) / (this.tick - this.prev) : 1
    for (const [id, at] of this.now) {
      const from = this.was.get(id)
      if (from) {
        if (this.sees(x, y, from.x + (at.x - from.x) * k, from.y + (at.y - from.y) * k)) return true
      } else if (tick === this.tick && this.sees(x, y, at.x, at.y)) return true
    }
    for (const [id, tickDied] of this.died) {
      const last = this.was.get(id)
      if (last && tick < tickDied && this.sees(x, y, last.x, last.y)) return true
    }
    return false
  }

  private sees(x0: number, y0: number, x1: number, y1: number): boolean {
    const level = this.level
    return level === undefined || hasLineOfSight(level, x0, y0, x1, y1, (tx, ty) => this.doors.has(ty * level.w + tx))
  }
}

/** Is it on the screen, and lit enough to make out? A blacked-out wing dims what
 * is in it (DARK_ALPHA) but still shows it; a brownout hides it. */
const onScreen = (e: Entity, sight: Sight | undefined, players: readonly Entity[]): boolean => {
  if (!sight) return true
  const { view, brownout } = sight
  const x = e.pos.x * TILE_PX
  const y = e.pos.y * TILE_PX
  if (x < view.x + TILE_PX || y < view.y + TILE_PX || x > view.x + view.w - TILE_PX || y > view.y + view.h - TILE_PX) return false
  if (!brownout) return true
  const lamp = Math.min(...players.map((p) => Math.hypot(p.pos.x - e.pos.x, p.pos.y - e.pos.y)))
  return lampDarkness(lamp) <= DARK_ALPHA
}
