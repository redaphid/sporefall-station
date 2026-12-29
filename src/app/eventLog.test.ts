// The renderer's event log (eventLog.ts): every recent sim tick's events, kept
// past the per-tick wipe of world.events, for consumers that skip ticks.

import { describe, expect, it } from 'vitest'
import { spawnNpc } from '../game/populate'
import { spawnPlayer } from '../game/player'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { SimEvent } from '../game/types'
import { createEventLog, createEventReader, EVENT_LOG_TICKS } from './eventLog'

const noise = (x: number): SimEvent => ({ type: 'noise', x, y: 0 })

describe('event log', () => {
  it('keeps each tick`s events after the sim wipes world.events', () => {
    const w = worldFromRows(walledRoom(20, 10), { seed: 5 })
    const p = spawnPlayer(w, 0, 5.5, 5.5)
    spawnNpc(w, 'mutant', 9.5, 5.5)
    const log = createEventLog()
    const seen: { tick: number; types: string[] }[] = []
    for (let i = 0; i < 60; i++) {
      runTicks(w, new Map([[0, { attack: true, aimX: 1, aimY: 0 }]]), 1)
      if (w.events.length > 0) seen.push({ tick: w.tick, types: w.events.map((e) => e.type) })
      log.afterTick(w.tick, w.events)
    }
    expect(p.dead).toBeFalsy()
    expect(seen.length).toBeGreaterThanOrEqual(3)
    expect(log.entries.map((e) => ({ tick: e.tick, types: e.events.map((x) => x.type) }))).toEqual(seen)
  })

  it('copies the events: wiping or refilling the source array changes nothing logged', () => {
    const log = createEventLog()
    const events = [noise(1)]
    log.afterTick(1, events)
    events.length = 0
    events.push(noise(2))
    expect(log.entries).toEqual([{ tick: 1, events: [noise(1)] }])
  })

  it('a tick with no events adds no entry', () => {
    const log = createEventLog()
    log.afterTick(1, [])
    log.afterTick(2, [noise(2)])
    log.afterTick(3, [])
    expect(log.entries.map((e) => e.tick)).toEqual([2])
  })

  it('afterTick ignores a repeat of the newest tick (a paused host calls it every frame)', () => {
    const log = createEventLog()
    const events = [noise(1)]
    for (let i = 0; i < 100; i++) log.afterTick(7, events)
    expect(log.entries).toEqual([{ tick: 7, events: [noise(1)] }])
  })

  it('frame appends: two client frames on one tick both land', () => {
    const log = createEventLog()
    log.frame(4, [noise(1)])
    log.frame(4, [noise(2)])
    log.frame(5, [noise(3)])
    expect(log.entries).toEqual([
      { tick: 4, events: [noise(1)] },
      { tick: 4, events: [noise(2)] },
      { tick: 5, events: [noise(3)] },
    ])
  })

  it(`keeps exactly the last ${EVENT_LOG_TICKS} ticks`, () => {
    const log = createEventLog()
    for (let t = 1; t <= 200; t++) log.afterTick(t, [noise(t)])
    expect(log.entries.map((e) => e.tick)).toEqual(Array.from({ length: EVENT_LOG_TICKS }, (_, k) => 200 - EVENT_LOG_TICKS + 1 + k))
  })

  it('a tick earlier than the newest (restart, rewind) starts the log over', () => {
    const log = createEventLog()
    for (let t = 1; t <= 10; t++) log.afterTick(t, [noise(t)])
    log.afterTick(3, [noise(-3)])
    expect(log.entries).toEqual([{ tick: 3, events: [noise(-3)] }])
    log.frame(1, [noise(-1)])
    expect(log.entries).toEqual([{ tick: 1, events: [noise(-1)] }])
  })
})

describe('event reader', () => {
  const view = (log: ReturnType<typeof createEventLog>, tick: number, runEpoch = 0) => ({ tick, runEpoch, events: [], eventLog: [...log.entries] })

  it('takes every tick of a slow frame, once, though view.events holds only the last', () => {
    const log = createEventLog()
    const read = createEventReader()
    for (let t = 1; t <= 4; t++) log.afterTick(t, [noise(t)])
    expect(read(view(log, 4))).toEqual([1, 2, 3, 4].map(noise))
    expect(read(view(log, 4)), 'a second frame of the tick').toEqual([])
    log.afterTick(5, [])
    log.afterTick(6, [noise(6)])
    expect(read(view(log, 6))).toEqual([noise(6)])
  })

  it('starts over with a new run, whether its ticks look older or newer', () => {
    const log = createEventLog()
    const read = createEventReader()
    for (let t = 1; t <= 3; t++) log.afterTick(t, [noise(t)])
    read(view(log, 3))
    expect(read(view(log, 0, 1)), 'the old run is not replayed before the new one ticks').toEqual([])
    for (let t = 1; t <= 5; t++) log.afterTick(t, [noise(10 + t)])
    expect(read(view(log, 5, 1))).toEqual([11, 12, 13, 14, 15].map(noise))
  })

  it('reads an entry added late to a tick it has already read', () => {
    const log = createEventLog()
    const read = createEventReader()
    const frame = (tick: number, ...events: SimEvent[]): readonly SimEvent[] => {
      log.frame(tick, events)
      return read(view(log, tick))
    }
    const lob = noise(1)
    expect([frame(100), frame(100, lob), frame(101), frame(102)]).toEqual([[], [lob], [], []])
    expect([frame(103, noise(2)), frame(103, noise(3)), frame(103)], 'two late batches in one tick').toEqual([[noise(2)], [noise(3)], []])
  })

  it('takes two late batches of one tick together when a frame was missed', () => {
    const log = createEventLog()
    const read = createEventReader()
    log.frame(100, [])
    read(view(log, 100))
    log.frame(100, [noise(1)])
    log.frame(100, [noise(2)])
    expect(read(view(log, 100))).toEqual([noise(1), noise(2)])
  })

  it('created mid-run, reads the history still held, once', () => {
    const log = createEventLog()
    for (let t = 500; t <= 503; t++) log.afterTick(t, [noise(t)])
    const read = createEventReader()
    expect(read(view(log, 503))).toEqual([500, 501, 502, 503].map(noise))
    expect(read(view(log, 503))).toEqual([])
  })

  it('goes on after a rewind, reading the replayed ticks and no old one', () => {
    const log = createEventLog()
    const read = createEventReader()
    for (let t = 50; t <= 60; t++) log.afterTick(t, [noise(t)])
    read(view(log, 60))
    expect(read(view(log, 52)), 'rewound, before the next tick').toEqual([])
    log.afterTick(53, [noise(530)])
    log.afterTick(54, [noise(540)])
    expect(read(view(log, 54))).toEqual([noise(530), noise(540)])
  })

  it('never reads events left unread from the run before a restart', () => {
    const log = createEventLog()
    const read = createEventReader()
    log.afterTick(5000, [noise(1)])
    read(view(log, 5000))
    log.afterTick(5001, [noise(2)])
    expect(read(view(log, 0, 1))).toEqual([])
    log.afterTick(1, [noise(3)])
    expect(read(view(log, 1, 1))).toEqual([noise(3)])
  })

  it("replays nothing on a guest's play again, whose ticks run on", () => {
    const log = createEventLog()
    const read = createEventReader()
    log.frame(100, [noise(1)])
    log.frame(101, [noise(2)])
    expect(read(view(log, 101, 0))).toEqual([noise(1), noise(2)])
    expect(read(view(log, 102, 1))).toEqual([])
    log.frame(103, [noise(3)])
    expect(read(view(log, 103, 1))).toEqual([noise(3)])
  })

  it('takes everything still held when the log trimmed past a slow reader', () => {
    const log = createEventLog()
    const read = createEventReader()
    log.afterTick(1, [noise(1)])
    read(view(log, 1))
    const last = EVENT_LOG_TICKS * 3
    for (let t = 2; t <= last; t++) log.afterTick(t, [noise(t)])
    const got = read(view(log, last))
    expect(got).toEqual(log.entries.flatMap((e) => e.events))
    expect(got).toHaveLength(EVENT_LOG_TICKS)
    expect(read(view(log, last))).toEqual([])
  })

  it('keeps two readers of one log apart', () => {
    const log = createEventLog()
    const [a, b] = [createEventReader(), createEventReader()]
    log.afterTick(1, [noise(1)])
    expect(a(view(log, 1))).toEqual([noise(1)])
    log.afterTick(2, [noise(2)])
    expect(a(view(log, 2))).toEqual([noise(2)])
    expect(b(view(log, 2))).toEqual([noise(1), noise(2)])
  })

  it('after forget, nobody reads what was; and the same tick is not told again', () => {
    const log = createEventLog()
    log.afterTick(1, [noise(1)])
    const held = log.entries
    log.forget()
    log.afterTick(1, [noise(1)])
    expect(createEventReader()(view(log, 1))).toEqual([])
    expect(log.entries).toBe(held) // the view of the run holds on to it
    log.afterTick(2, [noise(2)])
    expect(createEventReader()(view(log, 2))).toEqual([noise(2)])
  })

  it('falls back to view.events when the view has no log', () => {
    expect(createEventReader()({ tick: 1, runEpoch: 0, events: [noise(1)] })).toEqual([noise(1)])
  })
})
