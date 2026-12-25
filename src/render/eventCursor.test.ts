// The shift log's ribbon marker: every line read once, by every reader, however
// the pages are turned.

import { describe, expect, it } from 'vitest'
import { createEventLog, EVENT_LOG_TICKS } from '../app/eventLog'
import type { SimEvent } from '../game/types'
import { createEventCursor } from './eventCursor'

const line = (id: number): SimEvent => ({ type: 'bossDoorBreached', entityId: id, x: 0, y: 0 })
const ids = (entries: readonly { events: readonly SimEvent[] }[]): number[] =>
  entries.flatMap((e) => e.events.map((ev) => (ev.type === 'bossDoorBreached' ? ev.entityId : -1)))

describe('event cursor', () => {
  it('a guest reads an event that lands between two frames of one tick, exactly once', () => {
    const log = createEventLog()
    const read = createEventCursor()
    log.frame(99, [line(1)])
    expect(ids(read(log.entries))).toEqual([1])
    const got: number[] = []
    for (const [tick, events] of [[100, []], [100, [line(2)]], [101, []]] as [number, SimEvent[]][]) {
      log.frame(tick, events)
      got.push(...ids(read(log.entries)))
    }
    expect(got).toEqual([2])
  })

  it('reads two packets that share a tick, one frame each', () => {
    const log = createEventLog()
    const read = createEventCursor()
    log.frame(100, [line(1)])
    expect(ids(read(log.entries))).toEqual([1])
    log.frame(100, [line(2)])
    expect(ids(read(log.entries))).toEqual([2])
    expect(ids(read(log.entries))).toEqual([])
  })

  it('a slow frame that ran five ticks reads all five, in order, with their own ticks', () => {
    const log = createEventLog()
    const read = createEventCursor()
    for (let t = 1; t <= 5; t++) log.afterTick(t, [line(t)])
    const got = read(log.entries)
    expect(got.map((e) => e.tick)).toEqual([1, 2, 3, 4, 5])
    expect(ids(got)).toEqual([1, 2, 3, 4, 5])
  })

  it('takes what is left when the last page it read has aged out', () => {
    const log = createEventLog()
    const read = createEventCursor()
    log.afterTick(1, [line(1)])
    read(log.entries)
    log.afterTick(EVENT_LOG_TICKS + 40, [line(2)])
    log.afterTick(EVENT_LOG_TICKS + 41, [line(3)])
    expect(ids(read(log.entries))).toEqual([2, 3])
  })

  it('a rewound log is a new log: its events are read, the old ones are not replayed', () => {
    const log = createEventLog()
    const read = createEventCursor()
    log.afterTick(500, [line(1)])
    read(log.entries)
    log.afterTick(20, [])
    expect(read(log.entries)).toEqual([])
    log.afterTick(21, [line(2)])
    expect(ids(read(log.entries))).toEqual([2])
    expect(read(log.entries)).toEqual([])
  })

  it('keeps one place per reader, and an empty or missing log is quiet', () => {
    const log = createEventLog()
    const a = createEventCursor()
    const b = createEventCursor()
    expect(a([])).toEqual([])
    log.afterTick(1, [line(1)])
    expect(ids(a(log.entries))).toEqual([1])
    expect(ids(b(log.entries))).toEqual([1])
    expect(a(log.entries)).toEqual([])
  })
})
