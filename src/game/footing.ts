import type { Entity } from './entity'
import { bunkerLaneKeys, isSolidTile } from './levelgen/level'
import { roomOwningTile } from './levelgen/roomTypes'
import { safeRadius } from './populate'
import { vlen } from './simMath'
import { stairReservedKeys } from './stairs'
import type { World } from './world'

/**
 * The last look round before the doors open: nobody starts a floor standing in
 * the furniture, or in somebody else.
 *
 * The crew is placed before the rooms are furnished and before the doors are
 * hung, so about one body in nine used to begin inside a crate, a cabinet or a
 * shut door, and the ones told to hold their post stayed there. Here each of
 * them steps to the nearest clear tile of the SAME room, so a guard still guards
 * what it was given. Where two were dealt one spot, the
 * floor's quarry keeps it before a guard, and a guard before anyone passing.
 *
 * It draws no dice and moves no furniture. Every stream before and after it is
 * where it was, and a body that already had room does not move.
 */

const ORTHO = [
  [0, 1],
  [1, 0],
  [-1, 0],
  [0, -1],
] as const

/** Centres this close are one inside the other. Further off, a body on a tile's
 * edge is only leaning on the thing, and the crowd rule sees to that. */
const INSIDE = 0.5

/** How far, in steps, a body may be moved. A room with nothing clear that close
 * keeps its body where it is. */
const REACH = 8

/** Which building and room own a tile; room -1 is a doorway, building -1 is out
 * in the open. */
const placeOf = (w: World, e: Entity | undefined, tx: number, ty: number): { b: number; r: number } => {
  const bs = w.level.buildings
  const posted = e?.ai?.zone?.building
  if (posted !== undefined && bs[posted]) {
    const r = roomOwningTile(bs[posted].rooms, tx, ty)
    if (r >= 0) return { b: posted, r }
  }
  for (let b = 0; b < bs.length; b++) {
    const r = roomOwningTile(bs[b].rooms, tx, ty)
    if (r >= 0) return { b, r }
  }
  return { b: bs.findIndex((b) => b.doors.some((d) => d.x === tx && d.y === ty)), r: -1 }
}

/** The nearest clear tile this body could have been given instead. */
const clearTile = (
  w: World,
  e: Entity,
  isDoor: ReadonlySet<number>,
  taken: ReadonlySet<number>,
): { x: number; y: number } | undefined => {
  const lw = w.level.w
  const from = placeOf(w, e, Math.floor(e.pos.x), Math.floor(e.pos.y))
  const sameRoom = (tx: number, ty: number): boolean => {
    const at = placeOf(w, e, tx, ty)
    return at.b === from.b && (from.r < 0 && from.b >= 0 ? at.r >= 0 : at.r === from.r)
  }
  // Never from outside the berth the crew is promised at the airlock to inside it.
  const toAirlock = (x: number, y: number): number => vlen(x - w.level.spawn.x, y - w.level.spawn.y)
  const berth = toAirlock(e.pos.x, e.pos.y) >= safeRadius(w) ? safeRadius(w) : 0
  const start = Math.floor(e.pos.y) * lw + Math.floor(e.pos.x)
  const seen = new Set([start])
  let ring = [start]
  for (let step = 0; step < REACH && ring.length > 0; step++) {
    const next: number[] = []
    for (const k of ring) {
      for (const [dx, dy] of ORTHO) {
        const tx = (k % lw) + dx
        const ty = Math.floor(k / lw) + dy
        const key = ty * lw + tx
        if (seen.has(key) || isSolidTile(w.level, tx, ty) || isDoor.has(key) || !sameRoom(tx, ty)) continue
        seen.add(key)
        next.push(key)
        const x = tx + 0.5
        const y = ty + 0.5
        if (!taken.has(key) && toAirlock(x, y) >= berth) return { x, y }
      }
    }
    ring = next
  }
  return undefined
}

/** Walk everyone out of the furniture, the doorways and each other. Returns how
 * many moved. */
export const clearFootings = (w: World): number => {
  const lw = w.level.w
  const keyOf = (e: Entity): number => Math.floor(e.pos.y) * lw + Math.floor(e.pos.x)
  const isDoor = new Set<number>()
  const inTheWay = new Map<number, Entity>()
  const taken = new Set(stairReservedKeys(w.level))
  for (const b of w.level.buildings) for (const k of bunkerLaneKeys(b, lw)) taken.add(k)
  taken.add(Math.floor(w.level.spawn.y) * lw + Math.floor(w.level.spawn.x))
  taken.add(Math.floor(w.level.exit.y) * lw + Math.floor(w.level.exit.x))
  for (const e of w.entities) {
    if (e.dead) continue
    if (e.door) isDoor.add(keyOf(e))
    if (e.door || e.kind === 'interactable') inTheWay.set(keyOf(e), e)
    if (e.door || e.kind === 'interactable' || e.ai) taken.add(keyOf(e))
  }
  let moved = 0
  const standing = new Map<number, Entity>()
  const within = (e: Entity, other: Entity | undefined): boolean =>
    other !== undefined && vlen(e.pos.x - other.pos.x, e.pos.y - other.pos.y) < INSIDE
  const claim = (e: Entity): number => (e.id === w.mission.targetEntityId ? 0 : e.ai?.guard ? 1 : 2)
  for (const e of w.entities.filter((e) => e.ai && !e.dead).sort((a, b) => claim(a) - claim(b) || a.id - b.id)) {
    if (!within(e, inTheWay.get(keyOf(e))) && !within(e, standing.get(keyOf(e)))) {
      standing.set(keyOf(e), e)
      continue
    }
    const to = clearTile(w, e, isDoor, taken)
    if (!to) continue
    // Its post, and the first point of its round, are wherever it was put.
    const { x, y } = e.pos
    for (const at of [e.ai!.home, ...(e.ai!.params?.waypoints ?? [])]) {
      if (at.x === x && at.y === y) Object.assign(at, to)
    }
    Object.assign(e.pos, to)
    Object.assign(e.prevPos, to)
    taken.add(keyOf(e))
    standing.set(keyOf(e), e)
    moved++
  }
  return moved
}
