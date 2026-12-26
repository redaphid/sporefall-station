// Pure view-model for the SNITCH: a frightened settler running to a warden to
// report a player. The pixi layer (tellsLayer.ts) only draws what this returns.
//
//   runs  — settlers wearing the bubble: on their way to report a player, now
//   tips  — the report landing: the bubble passes from settler to warden
//   pops  — the bubble bursting because its settler was stopped or gave up
//
// The mark is a promise the player spends bullets on, so it is never a guess:
//
//   - Where the body carries its `ai` (solo, host, a restored `?state=` world),
//     the errand is read off it: goal `alert`, not told yet, scared of a player.
//   - A guest's bodies carry no `ai`. The `aiGoal` events do cross the wire and
//     say when an errand starts and ends, and who it is ABOUT (ErrandNews): a
//     settler reporting a stalker is doing the crew a favour. They also say
//     where the warden stands, who is often further off than a guest is told of
//     bodies: that is when the arrows are worth the most. A host from before
//     they said so leaves the scarer to be worked out from what a guest does
//     know: a settler that fled first named it (`aiGoal` flee), and one
//     frightened without a scratch saw a player do it, since only a player's
//     misdeed scares bystanders (relationships.commitMisdeed). One that was
//     itself hurt could be running from anyone, and is left unmarked.

import { createEventReader } from '../app/eventLog'
import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import { ALERT, FLEE } from '../game/systems/goalCodes'
import { isMovementLocked } from '../game/systems/statusFx'
import type { EntityId, Vec2 } from '../game/types'
import type { ErrandNews } from '../net/protocol/messages'

export interface SnitchUi {
  /** `guardId`: the warden being run to, when one is in view. `to`: where that
   * warden was last heard of, when it is not. */
  runs: { id: EntityId; guardId?: EntityId; to?: Vec2 }[]
  /** `x,y`: where the settler stood when it told. `age` in ticks. */
  tips: { fromId: EntityId; guardId: EntityId; culpritId: EntityId; x: number; y: number; age: number }[]
  pops: { x: number; y: number; age: number }[]
}

/** How long the warden wears the tip it was given. */
export const TIP_TICKS = 48
/** How long a burst bubble's scraps fly. */
export const POP_TICKS = 9

/** A settler hurt by who knows what: its scarer is not on the wire. */
const UNSURE = 'unsure'

/** What the news said of a runner: whom it tells on, and which warden, where. */
interface Errand {
  about?: EntityId
  guard?: EntityId
  to?: Vec2
}

type View = Pick<RenderView, 'tick' | 'runEpoch' | 'entities' | 'events' | 'eventLog'>

export interface SnitchTracker {
  update(view: View): SnitchUi
}

/** Where a runner is headed, as a guest can tell: the nearest warden, as the sim
 * picks it. One in view, unless the one the news spoke of is nearer than that. */
const nearestWarden = (entities: readonly Entity[], from: Entity, errand: Errand): { guardId?: EntityId; to?: Vec2 } => {
  let best: { guardId?: EntityId; to?: Vec2 } = {}
  let bestD = Infinity
  for (const e of entities) {
    if (e.dead || e.archetype !== 'warden') continue
    if (e.id === errand.guard) errand.to = { ...e.pos } // seen since: the news is old
    const d = Math.hypot(e.pos.x - from.pos.x, e.pos.y - from.pos.y)
    if (d >= bestD) continue
    bestD = d
    best = { guardId: e.id }
  }
  const { to } = errand
  return to && Math.hypot(to.x - from.pos.x, to.y - from.pos.y) < bestD ? { to } : best
}

export const createSnitchTracker = (): SnitchTracker => {
  const read = createEventReader()
  /** Who is on an errand to a warden, by the events alone. */
  const errands = new Map<EntityId, Errand>()
  const scarer = new Map<EntityId, EntityId | typeof UNSURE>()
  /** Who wore the bubble in the last frame, and where. */
  let worn = new Map<EntityId, { x: number; y: number }>()
  let tips: (Omit<SnitchUi['tips'][number], 'age'> & { at: number })[] = []
  let pops: { x: number; y: number; at: number }[] = []
  let lastTick = -1
  let epoch: number | undefined

  return {
    update(view) {
      const { tick } = view
      if (tick < lastTick || view.runEpoch !== epoch) {
        // Another run, or a rewind: entity ids mean other bodies now.
        errands.clear()
        scarer.clear()
        worn = new Map()
        tips = []
        pops = []
      }
      lastTick = tick
      epoch = view.runEpoch

      const byId = new Map(view.entities.map((e) => [e.id, e]))
      const isPlayer = (id: EntityId | undefined): boolean => id !== undefined && byId.get(id)?.playerCtl !== undefined
      const told = new Set<EntityId>()
      const killed = new Set<EntityId>()

      for (const ev of read(view)) {
        if (ev.type === 'hit') scarer.set(ev.targetId, UNSURE)
        else if (ev.type === 'death') {
          killed.add(ev.entityId)
          errands.delete(ev.entityId)
          scarer.delete(ev.entityId)
          for (const [id, { about, guard }] of errands) if (guard === ev.entityId) errands.set(id, { about })
        } else if (ev.type === 'aiGoal') {
          const { about, to } = ev as ErrandNews
          if (ev.goal === ALERT) errands.set(ev.entityId, { about, guard: ev.targetId, to: to && { x: to[0] + 0.5, y: to[1] + 0.5 } })
          else errands.delete(ev.entityId)
          if (ev.goal === FLEE && ev.targetId !== undefined) scarer.set(ev.entityId, ev.targetId)
          else if (ev.goal !== FLEE && ev.goal !== ALERT) scarer.delete(ev.entityId) // calm again
        } else if (ev.type === 'alerted') {
          errands.delete(ev.byId)
          told.add(ev.byId)
          const from = byId.get(ev.byId) ?? byId.get(ev.entityId)
          if (from && isPlayer(ev.targetId))
            tips.push({ fromId: ev.byId, guardId: ev.entityId, culpritId: ev.targetId, x: from.pos.x, y: from.pos.y, at: tick })
        }
      }

      const telling = (e: Entity): boolean => {
        if (e.dead || isMovementLocked(e)) return false
        // The goal, not the mode: a second fright on the way flips the mode for a
        // tick and the errand carries on. `alerted` = this one is already told.
        if (e.ai) return e.ai.goal === ALERT && e.ai.alerted !== e.ai.fearId && isPlayer(e.ai.fearId)
        const errand = errands.get(e.id)
        if (!errand) return false
        const by = errand.about ?? scarer.get(e.id)
        return by === undefined || (by !== UNSURE && isPlayer(by))
      }
      const runs: SnitchUi['runs'] = []
      const now = new Map<EntityId, { x: number; y: number }>()
      for (const e of view.entities) {
        if (!telling(e)) continue
        now.set(e.id, { x: e.pos.x, y: e.pos.y })
        runs.push({ id: e.id, ...(e.ai ? { guardId: e.ai.targetId } : nearestWarden(view.entities, e, errands.get(e.id)!)) })
      }
      // A bubble that came off without being delivered bursts where it was. One
      // that merely left a guest's view just leaves.
      for (const [id, at] of worn) if (!now.has(id) && !told.has(id) && (byId.has(id) || killed.has(id))) pops.push({ ...at, at: tick })
      worn = now

      tips = tips.filter((t) => tick - t.at < TIP_TICKS)
      pops = pops.filter((p) => tick - p.at < POP_TICKS)
      return {
        runs,
        tips: tips.map(({ at, ...t }) => ({ ...t, age: tick - at })),
        pops: pops.map(({ at, ...p }) => ({ ...p, age: tick - at })),
      }
    },
  }
}
