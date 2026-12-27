// "What was that?" "Deck six." "Oh. Not us, then."

import { describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { feltBy, nearness, type Glass } from './nearness'

/** 26 tiles by 12 of a big deck, the way a phone shows it. */
const PHONE: Glass = { x: 40 * 32, y: 20 * 32, w: 26 * 32, h: 12 * 32 }

describe('how near a place is', () => {
  it('everything on the glass is as near as can be, to its last corner', () => {
    for (let x = 40; x <= 66; x += 0.5) for (let y = 20; y <= 32; y += 0.5) expect(nearness(PHONE, x, y)).toBe(1)
  })

  it('one more screen past any edge it is gone, and so is all beyond', () => {
    for (const [x, y] of [[14, 26], [92, 26], [53, 8], [53, 44], [0, 0], [500, 26], [53, -900], [1e9, 1e9]]) expect(nearness(PHONE, x, y), `${x},${y}`).toBe(0)
  })

  it('half a screen past each edge it is half', () => {
    for (const [x, y] of [[27, 26], [79, 26], [53, 14], [53, 38]]) expect(nearness(PHONE, x, y), `${x},${y}`).toBeCloseTo(0.5)
  })

  it('there is no cliff: a step of a tile never takes more than a tenth, and never gives any back', () => {
    let last = 1
    for (let y = 32; y <= 46; y += 0.25) {
      const now = nearness(PHONE, 53, y)
      expect(now).toBeLessThanOrEqual(last)
      expect(last - now).toBeLessThan(0.03)
      last = now
    }
    expect(last).toBe(0)
  })

  it('a corner is as far off as the worse of its two sides', () => {
    expect(nearness(PHONE, 79, 26)).toBe(nearness(PHONE, 79, 33))
    expect(nearness(PHONE, 67, 38)).toBeCloseTo(0.5)
  })

  it('a blast is as near as its rim', () => {
    expect(nearness(PHONE, 69, 26, 3)).toBe(1)
    expect(nearness(PHONE, 69, 26, 2)).toBeLessThan(1)
    expect(nearness(PHONE, 38, 26, 2)).toBe(1)
    expect(nearness(PHONE, 53, 35, 3)).toBe(1)
  })

  it('a big screen is moved by all that it shows', () => {
    const tv: Glass = { x: 0, y: 0, w: 60 * 32, h: 34 * 32 }
    expect(nearness(tv, 59, 33)).toBe(1)
  })

  it('before there is a picture everything counts, as it always did', () => {
    expect(nearness({ x: 0, y: 0, w: 0, h: 0 }, 900, 900)).toBe(1)
    expect(nearness({ x: NaN, y: NaN, w: NaN, h: NaN }, 3, 3)).toBe(1)
  })

  it('a place that is no number is no place', () => {
    for (const bad of [NaN, Infinity, -Infinity, undefined as unknown as number]) {
      expect(nearness(PHONE, bad, 26)).toBe(0)
      expect(nearness(PHONE, 53, bad)).toBe(0)
    }
  })
})

const somebody = (id: number, slot: number, x = 500): Entity => {
  const e = makeEntity('player', 'player', x, 26)
  e.id = id
  e.playerCtl = { playerId: slot } as Entity['playerCtl']
  return e
}
const [ada, bea, cy] = [somebody(1, 0), somebody(2, 1), somebody(3, 2)]
const felt = (ev: SimEvent, over: Partial<RenderView> = {}, onStorey: (x: number) => boolean = () => true): number =>
  feltBy({ self: ada, entities: [ada, bea, cy], ...over } as RenderView, PHONE, onStorey)(ev)

describe('whose it is', () => {
  const FAR = { x: 500, y: 26 }

  it('what happens to you is always yours, wherever the camera went', () => {
    expect(felt({ type: 'hit', ...FAR, targetId: 1, amount: 9 })).toBe(1)
    expect(felt({ type: 'death', ...FAR, entityId: 1 })).toBe(1)
    expect(felt({ type: 'shock', ...FAR, targetId: 1 })).toBe(1)
    expect(felt({ type: 'steam', ...FAR, entityId: 1 })).toBe(1)
    expect(felt({ type: 'hit', ...FAR, targetId: 1, amount: 9 }, {}, () => false)).toBe(1)
  })

  it('and so is what happens to whoever shares your screen, and to nobody else', () => {
    const hit = (targetId: number): SimEvent => ({ type: 'hit', ...FAR, targetId, amount: 9 })
    expect([1, 2, 3].map((id) => felt(hit(id), { sofa: [1] }))).toEqual([1, 1, 0])
    expect([1, 2, 3].map((id) => felt(hit(id)))).toEqual([1, 0, 0])
    expect(felt(hit(77), { sofa: [1] })).toBe(0)
  })

  it('a dead player feels it where the picture is: over the shoulder of the one they watch', () => {
    const watching = { slot: 2, ...cy } as unknown as RenderView['watching']
    expect(felt({ type: 'hit', x: 53, y: 26, targetId: 3, amount: 9 }, { watching })).toBe(1)
    expect(felt({ type: 'explosion', ...FAR, radius: 2 }, { watching })).toBe(0)
  })

  it('with nobody left at all it still is where the picture is', () => {
    const nobody = { self: undefined, entities: [] }
    expect(felt({ type: 'death', x: 53, y: 26, entityId: 9 }, nobody)).toBe(1)
    expect(felt({ type: 'death', ...FAR, entityId: 9 }, nobody)).toBe(0)
    expect(felt({ type: 'explosion', ...FAR, radius: 2 }, nobody)).toBe(0)
  })

  it('another storey is another world, however close it lies on the map', () => {
    expect(felt({ type: 'explosion', x: 53, y: 26, radius: 2 }, {}, (x) => x < 50)).toBe(0)
    expect(felt({ type: 'explosion', x: 45, y: 26, radius: 2 }, {}, (x) => x < 50)).toBe(1)
  })

  it('news without a place is for everybody', () => {
    const news: SimEvent[] = [
      { type: 'missionComplete', description: '' },
      { type: 'stationAlert', focusId: 9, doorsOpened: 0, hunters: 3 },
      { type: 'floorChange', floor: 2 },
      { type: 'pickup', entityId: 5, byId: 3, itemId: 'cash' },
    ]
    for (const ev of news) expect(felt(ev, {}, () => false), ev.type).toBe(1)
  })
})
