// WHAT IS GOING ON IN THERE, for the marks over a body's head: scared of the
// flames, blind with spore, hurt and falling back, or here to do the healing.
//
// Solo and on a host a body carries its `ai`, and the answer is read off it. A
// co-op guest's bodies arrive without one, so a guest works it out from what it
// is sent, and marks nothing it cannot back up:
//
//   medic   only a raid musters a Bog Mender, and always as its medic
//   blind   the spore status is on the wire; who shrugs it off is in the data
//   hurt    `aiGoal` says when a raider falls back, and when it stops
//   scared  a body set alight bolts that instant, from a place and not a person:
//           an `aiGoal` flee that names nobody, just as the flames appear or
//           on the heels of a hit that fed them. One that has been burning a
//           while and runs unprovoked caught its fear from the crowd
//
// Read-only over the RenderView; ticks, not wall-clock, so a replay draws the same.

import type { RenderView } from '../app/session'
import { NPCS } from '../game/data/npcs'
import type { Entity } from '../game/entity'
import { FALLBACK, FLEE } from '../game/systems/goalCodes'
import { sporeBlinded } from '../game/systems/goals'
import { hasStatus, PANIC_TICKS, panicAt } from '../game/systems/statusFx'
import type { EntityId } from '../game/types'

/** The flames and the news of the bolt come in separate messages, either first. */
const SAME_FRIGHT = 12
/** A body that is hit thinks again on the next tick. */
const ON_THE_HEELS = 2

export interface Minds {
  /** Once per drawn frame, with the events no frame has shown yet. */
  update(view: Pick<RenderView, 'tick' | 'floor' | 'events' | 'entities'> & Partial<Pick<RenderView, 'runEpoch'>>): void
  scared(e: Entity): boolean
  blind(e: Entity): boolean
  hurt(e: Entity): boolean
  medic(e: Entity): boolean
}

export const createMinds = (): Minds => {
  let tick = -1
  let floor: number | undefined
  let epoch: number | undefined
  /** Any mind in view at all means this is the sim's own phone, and a body here
   * without one (a stage dummy) really has none. */
  let source = false
  /** When each body was last heard to run from nobody in particular. */
  const bolted = new Map<EntityId, number>()
  const running = new Set<EntityId>()
  const fallingBack = new Set<EntityId>()
  /** Each burning body, and the tick its flames appeared. */
  const caught = new Map<EntityId, number>()
  /** When each body was last heard to be hit. */
  const struck = new Map<EntityId, number>()
  /** Until when each body is out of its mind with fright. */
  const scaredUntil = new Map<EntityId, number>()

  const since = (when: ReadonlyMap<EntityId, number>, id: EntityId): number => tick - (when.get(id) ?? -Infinity)
  const forget = (id: EntityId): void => {
    for (const known of [bolted, running, fallingBack, scaredUntil]) known.delete(id)
  }

  return {
    update(view) {
      if (view.tick < tick || view.floor !== floor || view.runEpoch !== epoch) {
        // Other bodies wear these ids now.
        for (const known of [bolted, running, fallingBack, caught, struck, scaredUntil]) known.clear()
      }
      ;({ tick, floor, runEpoch: epoch } = view)
      source = view.entities.some((e) => e.ai)
      for (const ev of view.events) {
        if (ev.type === 'death' || ev.type === 'dissolve') forget(ev.entityId)
        else if (ev.type === 'hit') struck.set(ev.targetId, tick)
        else if (ev.type === 'aiGoal') {
          forget(ev.entityId)
          if (ev.goal === FALLBACK) fallingBack.add(ev.entityId)
          if (ev.goal !== FLEE) continue
          running.add(ev.entityId)
          if (ev.targetId !== undefined) continue
          bolted.set(ev.entityId, tick)
          const lit = caught.get(ev.entityId)
          if (lit === undefined) continue // the flames may be a message behind: see below
          if (tick - lit <= SAME_FRIGHT || since(struck, ev.entityId) <= ON_THE_HEELS) scaredUntil.set(ev.entityId, tick + PANIC_TICKS)
        }
      }
      for (const e of view.entities) {
        if (e.ai) continue
        if (!hasStatus(e, 'burning')) caught.delete(e.id)
        else if (!caught.has(e.id)) {
          caught.set(e.id, tick)
          if (since(bolted, e.id) <= SAME_FRIGHT) scaredUntil.set(e.id, bolted.get(e.id)! + PANIC_TICKS)
          // Lit while already on the run, it just runs harder: no event says so.
          else if (running.has(e.id)) scaredUntil.set(e.id, tick + PANIC_TICKS)
        }
      }
    },
    scared: (e) => (source ? !!e.ai && panicAt(e, tick) : tick < (scaredUntil.get(e.id) ?? 0)),
    blind: (e) => (source ? !!e.ai && sporeBlinded(e) : hasStatus(e, 'spore') && (NPCS[e.archetype]?.resist?.spore ?? 1) > 0),
    hurt: (e) => (source ? !!e.ai?.group && !!e.ai.healing : fallingBack.has(e.id)),
    medic: (e) => (source ? e.ai?.group?.role === 'medic' : e.archetype === 'mender'),
  }
}
