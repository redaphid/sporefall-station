// Bluetooth is a narrow pipe, and every word on it is paid for. A few pieces of
// news carry a word more than the sim gave them, because the friend's phone
// cannot look into a creature's head. These are the words, and their price.

import { describe, expect, it } from 'vitest'
import { ALERT, FLEE } from '../../game/systems/goalCodes'
import type { SimEvent } from '../../game/types'
import { encodeJson } from '../framing/codec'
import { MsgType } from '../types'
import { wireEvents, type HostKnows } from './messages'

const bytes = (events: readonly SimEvent[]): number => encodeJson(MsgType.Events, { tick: 4021, events }).length
const host: HostKnows = {
  isBlow: (id) => id === 3 || id === 4,
  shoveOf: (id) => (id === 3 ? { x: -11.98, y: 0.04 } : undefined),
  scarerOf: (id) => (id === 210 ? 401 : undefined),
  whereIs: (id) => (id === 77 ? { x: 21.4, y: 44.9 } : undefined),
  packOf: (g) => (g === 7 ? [311, 312, 313, 314] : []),
}
const alarmed: SimEvent = { type: 'aiGoal', entityId: 210, goal: ALERT, prev: FLEE, targetId: 77 }
const hunt: SimEvent = { type: 'packHunt', groupId: 7, targetId: 401, count: 4 }
const rage: SimEvent = { type: 'packRage', groupId: 7, targetId: 401, x: 9.25, y: 4.5, count: 4 }

describe('the few words the host adds', () => {
  it('whom a settler is running to report, and the tile its warden stands on, for two dozen bytes', () => {
    expect(wireEvents([alarmed], host)).toEqual([{ ...alarmed, about: 401, to: [21, 44] }])
    expect(bytes(wireEvents([alarmed], host)) - bytes([alarmed])).toBe(25)
  })

  it('either one without the other, when that is all it knows', () => {
    const [toNobody, ofNobody] = [{ ...alarmed, targetId: undefined }, { ...alarmed, entityId: 211 }]
    expect(wireEvents([toNobody, { ...alarmed, targetId: 78 }, ofNobody], host)).toEqual([
      { ...toNobody, about: 401 },
      { ...alarmed, targetId: 78, about: 401 },
      { ...ofNobody, to: [21, 44] },
    ])
  })

  it('which hounds a pack is, for two dozen', () => {
    for (const ev of [hunt, rage]) {
      expect(wireEvents([ev], host)).toEqual([{ ...ev, pack: [311, 312, 313, 314] }])
      expect(bytes(wireEvents([ev], host)) - bytes([ev])).toBe(25)
    }
  })

  it('how fast a blow threw a body, for under two dozen, and for nothing if it did not', () => {
    const hit = (targetId: number): SimEvent => ({ type: 'hit', x: 3.5, y: 4.5, targetId, amount: 22 })
    expect(wireEvents([hit(3), hit(4), hit(5)], host)).toEqual([{ ...hit(3), blow: true, shove: [-12, 0] }, { ...hit(4), blow: true }, hit(5)])
    expect(bytes(wireEvents([hit(3)], host)) - bytes(wireEvents([hit(4)], host).map((e) => ({ ...e, targetId: 3 })))).toBe(16)
    expect(JSON.stringify(wireEvents([hit(3)], { ...host, shoveOf: () => ({ x: -0.01, y: 7 }) }))).toContain('"shove":[0,7]')
  })

  it('nothing it does not know, and nothing about any other errand', () => {
    const flight: SimEvent = { ...alarmed, goal: FLEE }
    const stranger: SimEvent = { ...alarmed, entityId: 211, targetId: 78 }
    expect(wireEvents([flight, stranger], host)).toEqual([flight, stranger])
    expect(wireEvents([alarmed, hunt, rage])).toEqual([alarmed, hunt, rage])
  })

  it('and never on the sim`s own list', () => {
    const own = [alarmed, hunt, rage].map((e) => Object.freeze({ ...e }))
    wireEvents(own, host)
    expect(own).toEqual([alarmed, hunt, rage])
  })
})
