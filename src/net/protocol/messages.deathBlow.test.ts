// What a death costs to say out loud. Bluetooth is a narrow pipe and events
// travel as JSON, so the killing blow is two small whole numbers, paid for by
// rounding the place the body fell. This pins the price: if it goes up,
// somebody should have to come here and say so.

import { describe, expect, it } from 'vitest'
import { BLOW_DIRS, BLOW_FULL, onDeathGrid } from '../../game/systems/deathBlow'
import { loadFixture } from '../../game/testkit'
import { emptyInput, type SimEvent } from '../../game/types'
import { tickWorld } from '../../game/world'
import { frameMessage, StreamReader } from '../framing/chunkedStream'
import { decodeJson, encodeJson } from '../framing/codec'
import { MsgType } from '../types'
import { wireEvents, type EventsMsg } from './messages'

type Death = Extract<SimEvent, { type: 'death' }>

const say = (events: readonly SimEvent[]): Uint8Array => encodeJson(MsgType.Events, { tick: 4021, events })

/** The bytes a death adds to its tick's message, over what it cost before it
 * said anything about the blow. */
const extra = (d: Death): number => {
  const before = { type: d.type, x: d.x, y: d.y, entityId: d.entityId }
  return say(wireEvents([d])).length - say([before]).length
}

/** A body where bodies really fall: positions are never round. */
const fell: Death = { type: 'death', x: 34.78232323514269, y: 61.279879014604354, entityId: 146 }

describe('the price of a death on the wire', () => {
  it('a shove adds a handful of bytes, and a death nobody caused is cheaper than it was', () => {
    expect(extra({ ...fell, dir: 40, force: 58 })).toBe(1)
    expect(extra({ ...fell, dir: BLOW_DIRS - 1, force: BLOW_FULL })).toBe(2)
    expect(extra({ ...fell, force: 0 })).toBe(-9)
  })

  const worstAt = (x: number, y: number): number => {
    let worst = 0
    for (let dir = 0; dir < BLOW_DIRS; dir++) for (const force of [1, 40, 99, BLOW_FULL]) worst = Math.max(worst, extra({ ...fell, x, y, dir, force }))
    return worst
  }

  it('a body that fell on a round number has nothing to trade in: 21', () => {
    expect(worstAt(9.5, 5.5)).toBe(21)
  })

  it('one that fell on a short number off the grid pays to be rounded: 31, the very worst', () => {
    expect(worstAt(0.2, 0.2)).toBe(31)
    // Every two-decimal place in a tile, on both axes: none is dearer.
    for (let i = 0; i < 100; i++) expect(extra({ ...fell, x: i / 100, y: i / 100, dir: BLOW_DIRS - 1, force: BLOW_FULL })).toBeLessThanOrEqual(31)
  })

  // One siege is a handful of deaths, and which bodies fall where decides the
  // average: any change to how anything fights moves it. So the castle is stormed
  // from every side, and the price is taken over all of the fallen.
  it('over many sieges a death costs, on average, a few bytes', () => {
    const costs: number[] = []
    for (const [moveX, moveY] of [[0, -1], [0, 0], [1, -1], [-1, -1]])
      for (const [aimX, aimY] of [[0, -1], [1, 0], [-1, 0]]) {
        const w = loadFixture('castle-siege')
        for (let i = 0; i < 1200; i++) {
          tickWorld(w, new Map([[0, { ...emptyInput(), moveX, moveY, aimX, aimY, attack: true, special: i % 90 === 0 }]]))
          for (const e of w.events) if (e.type === 'death') costs.push(extra(e))
        }
      }
    expect(costs.length).toBeGreaterThan(40)
    expect(costs.reduce((a, b) => a + b, 0) / costs.length).toBeLessThan(6)
  })
})

describe('what arrives', () => {
  it('one death fits one 180-byte packet, and comes out whole over the smallest one too', () => {
    const msg = say(wireEvents([{ ...fell, dir: 63, force: 100 }]))
    expect(frameMessage(msg, 180)).toHaveLength(1)
    for (const mtu of [20, 180]) {
      const got: EventsMsg[] = []
      const reader = new StreamReader()
      for (const packet of frameMessage(msg, mtu)) reader.push(packet, (m) => got.push(decodeJson<EventsMsg>(m)))
      expect(got).toEqual([{ tick: 4021, events: [{ ...fell, x: 34.78125, y: 61.28125, dir: 63, force: 100 }] }])
    }
  })

  it('is never more than a quarter pixel from where the host saw it, and rounding twice is rounding once', () => {
    for (const v of [0, 0.35009999999999997, 1 / 3, 34.78232323514269, 63.649899999999995]) {
      expect(Math.abs(onDeathGrid(v) - v) * 32).toBeLessThanOrEqual(0.25)
      expect(onDeathGrid(onDeathGrid(v))).toBe(onDeathGrid(v))
    }
  })

  it('a hit is moved by the same hair; every other event, and the tick around it, goes out untouched; the host keeps its own copy', () => {
    const tick: SimEvent[] = [
      { type: 'hit', x: 34.78232323514269, y: 1 / 3, targetId: 146, amount: 14 },
      { ...fell, force: 0 },
      { type: 'explosion', x: 0.1, y: 0.2, radius: 2.2 },
      { type: 'doorToggle', entityId: 7, open: true },
    ]
    const kept = structuredClone(tick)
    const sent = wireEvents(tick)
    expect(sent[0]).toEqual({ type: 'hit', x: 34.78125, y: 0.328125, targetId: 146, amount: 14 })
    for (const i of [2, 3]) expect(sent[i]).toBe(tick[i])
    expect(sent[1]).toEqual({ ...fell, x: 34.78125, y: 61.28125, force: 0 })
    expect(tick).toEqual(kept)
  })
})
