// Test support: watch a real world run the way a screen does, on the host's own
// phone or on a guest's. A guest's bodies go through the real snapshot codec (so
// no `ai`) and its events through JSON, exactly what the wire gives it.

import { createEventLog, type TickEvents } from '../app/eventLog'
import { hostKnows } from '../app/hostKnows'
import type { Entity } from '../game/entity'
import type { InputCmd, SimEvent } from '../game/types'
import { runTicks } from '../game/testkit'
import type { World } from '../game/world'
import { applyWireEntity, decodeSnapshot, encodeSnapshot, toWireEntity, wireEvents } from '../net/protocol/messages'

export type Seat = 'host' | 'guest'
export const SEATS: readonly Seat[] = ['host', 'guest']

export interface ScreenView {
  tick: number
  runEpoch: number
  entities: Entity[]
  events: SimEvent[]
  eventLog: readonly TickEvents[]
}

export interface Screen {
  /** Run `n` ticks, drawing a frame every `stride` ticks. */
  run(n: number, each?: (view: ScreenView) => void, stride?: number, inputs?: Map<number, Partial<InputCmd>>): void
  /** Land `blow` inside the next tick, where the combat systems land theirs: its
   * events belong to that tick and its dead are swept with it. (Done between
   * ticks, the next tick would wipe the events before anyone read them.) */
  strike(blow: () => void): void
  /** The view of the world as it stands. */
  view(): ScreenView
}

const toGuest = (w: World, seen: Map<number, Entity>): Entity[] => {
  const alive = w.entities.filter((e) => !e.dead)
  const snap = decodeSnapshot(
    encodeSnapshot({ tick: w.tick, epoch: 1, floor: w.floor, alarm: w.alarm, lastInputSeq: 0, entities: alive.map((e) => toWireEntity(e, w.tick, w.byId)) }),
  )
  const out = snap.entities.map((we) => {
    const e = applyWireEntity(seen.get(we.id), we, w.tick)
    e.prevPos = { x: e.pos.x, y: e.pos.y }
    e.pos = { x: we.x, y: we.y }
    return e
  })
  seen.clear()
  for (const e of out) seen.set(e.id, e)
  return out
}

/** `hush`: a host from before the news said whom and which (HostKnows). */
export const watch = (w: World, seat: Seat, runEpoch = 1, hush = false): Screen => {
  const log = createEventLog()
  const seen = new Map<number, Entity>()
  let blows: (() => void)[] = []
  const land = (): void => {
    for (const blow of blows) blow()
    blows = []
    for (const e of w.entities) if (e.dead) w.byId.delete(e.id)
    w.entities = w.entities.filter((e) => !e.dead)
  }
  const view = (): ScreenView => ({
    tick: w.tick,
    runEpoch,
    entities: seat === 'host' ? w.entities : toGuest(w, seen),
    events: [], // what the log is for: nobody here may read the last tick alone
    eventLog: log.entries,
  })
  return {
    view,
    strike: (blow) => void blows.push(blow),
    run(n, each, stride = 1, inputs = new Map()) {
      for (let i = 1; i <= n; i++) {
        runTicks(w, inputs, 1)
        if (blows.length > 0) land()
        log.afterTick(w.tick, seat === 'host' ? w.events : (JSON.parse(JSON.stringify(wireEvents(w.events, hush ? {} : hostKnows(w)))) as SimEvent[]))
        if (i % stride === 0) each?.(view())
      }
    },
  }
}
