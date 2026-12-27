// "Left," says Bea, with her eyes shut. She is right. It is on the left.

import { describe, expect, it } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import type { SimEvent } from '../game/types'
import { AT_YOUR_EAR, evenOut, FAR_CUT, hearingIn, PAN_MAX, type Heard } from './hearing'
import type { Glass } from './nearness'

/** 26 tiles by 12, its middle at 53, 26. */
const PHONE: Glass = { x: 40 * 32, y: 20 * 32, w: 26 * 32, h: 12 * 32 }
const [MID, FAR] = [{ x: 53, y: 26 }, { x: 500, y: 26 }]

const body = (id: number, at: { x: number; y: number }, slot?: number): Entity => {
  const e = makeEntity(slot === undefined ? 'npc' : 'player', slot === undefined ? 'mutant' : 'player', at.x, at.y)
  e.id = id
  if (slot !== undefined) e.playerCtl = { playerId: slot } as Entity['playerCtl']
  return e
}
const [ada, bea] = [body(1, MID, 0), body(2, FAR, 1)]
const DOOR = 50
const hear = (ev: SimEvent, over: Partial<RenderView> = {}, onStorey = (x: number): boolean => x > -1e9): Heard =>
  hearingIn({ self: ada, entities: [ada, bea, body(DOOR, { x: 41, y: 26 })], ...over } as RenderView, PHONE, onStorey)(ev)
const boom = (x: number, y = 26): SimEvent => ({ type: 'explosion', x, y, radius: 0 })
const thump = (x: number, y = 26, targetId = 9): SimEvent => ({ type: 'hit', x, y, targetId, amount: 5 })

/** What each ear gets of a sound, 1 being what it gets of one in the middle. */
const ears = ({ vol, pan }: Heard): [number, number] => {
  const a = ((pan + 1) * Math.PI) / 4 // as a StereoPannerNode turns
  return pan ? [vol * evenOut(pan) * Math.cos(a), vol * evenOut(pan) * Math.sin(a)] : [vol, vol]
}

describe('which side it is on', () => {
  it('in the middle of the picture it is in the middle, to the letter what it was', () => {
    for (const y of [20, 26, 32]) expect(hear(boom(53, y))).toEqual({ vol: 1, pan: 0, cut: Infinity })
  })

  it('left is left and right is right, the further the more, and both alike', () => {
    let last = -1
    for (let x = 40; x <= 66; x++) {
      const { pan } = hear(boom(x))
      expect(pan).toBeGreaterThan(last)
      expect(pan).toBeCloseTo(-hear(boom(106 - x)).pan, 9)
      last = pan
    }
    expect([hear(boom(40)).pan, hear(boom(66)).pan]).toEqual([-PAN_MAX, PAN_MAX])
  })

  it('no ear ever gets more than two thirds, wherever it was', () => {
    for (const x of [-1e6, 0, 14, 40, 53, 66, 92, 500, 1e6]) {
      const [l, r] = ears({ ...hear(boom(x)), vol: 1 })
      expect(Math.max(l, r) / (l + r)).toBeLessThanOrEqual(2 / 3 + 1e-9)
      expect(Math.min(l, r)).toBeGreaterThan(0.66)
    }
  })

  it('both together are as loud from anywhere on the glass as from the middle: a phone has one speaker', () => {
    for (let x = 40; x <= 66; x += 0.5) {
      const [l, r] = ears(hear(boom(x)))
      expect(l + r).toBeCloseTo(2, 9)
    }
  })

  it('up and down have no side', () => {
    expect(hear(boom(53, 90)).pan).toBe(0)
  })
})

describe('how far off it is', () => {
  it('all that is on the glass is as loud and as clear as it ever was', () => {
    for (let x = 40; x <= 66; x += 2) for (let y = 20; y <= 32; y += 2) expect(hear(thump(x, y))).toMatchObject({ vol: 1, cut: Infinity })
  })

  it('past it everything gets softer and duller, step by step, and nothing jumps', () => {
    let last = hear(thump(66))
    for (let x = 66.25; x < 92; x += 0.25) {
      const now = hear(thump(x))
      expect(now.vol).toBeLessThan(last.vol)
      expect(last.vol - now.vol).toBeLessThan(0.03)
      expect(now.cut).toBeLessThan(last.cut)
      last = now
    }
    expect(last.vol).toBeLessThan(0.001)
    expect(last.cut).toBeLessThan(FAR_CUT * 1.05)
  })

  it('five halls away a blow, a door and a find are not heard at all', () => {
    const far = body(60, FAR)
    const over = { entities: [ada, bea, far] }
    for (const ev of [
      thump(500),
      { type: 'death', ...FAR, entityId: 9 },
      { type: 'doorToggle', entityId: 60, open: true },
      { type: 'pickup', entityId: 60, byId: 2, itemId: 'cash' },
      { type: 'pickStart', entityId: 60, byId: 2, ticks: 9 },
      { type: 'steam', ...FAR, entityId: 9 },
    ] as SimEvent[]) expect(hear(ev, over).vol, ev.type).toBe(0)
  })

  it('a blast there is a thud in the hull', () => {
    for (const ev of [boom(500), { type: 'doorBreach', entityId: 60, ...FAR } as SimEvent]) {
      const { vol, cut } = hear(ev)
      expect(vol).toBeGreaterThan(0.05)
      expect(vol).toBeLessThan(0.2)
      expect(cut).toBe(FAR_CUT)
    }
  })

  it('what calls for you is never out of earshot: a brute that scrapes the floor, a friend who falls', () => {
    expect(hear({ type: 'windup', ...FAR, entityId: 9 } as SimEvent).vol).toBeGreaterThan(0.3)
    expect(hear({ type: 'death', ...FAR, entityId: 2 }).vol).toBeGreaterThan(0.3)
    expect(hear({ type: 'death', ...FAR, entityId: 2 }).pan).toBe(PAN_MAX)
  })
})

describe('whose it is', () => {
  it('what happens to you, and what you do yourself, is at your ear, wherever the camera is', () => {
    for (const ev of [
      thump(500, 26, 1),
      { type: 'death', ...FAR, entityId: 1 },
      { type: 'pickup', entityId: 60, byId: 1, itemId: 'cash' },
      { type: 'pickStart', entityId: 60, byId: 1, ticks: 9 },
    ] as SimEvent[]) expect(hear(ev, {}, () => false), ev.type).toBe(AT_YOUR_EAR)
  })

  it('and so for everybody on the sofa, and for no friend elsewhere', () => {
    expect(hear(thump(500, 26, 2), { sofa: [1] })).toBe(AT_YOUR_EAR)
    expect(hear(thump(500, 26, 2)).vol).toBe(0)
  })

  it('the klaxon, the jingle and the lift are for the whole station', () => {
    for (const ev of [
      { type: 'missionComplete', description: '' },
      { type: 'stationAlert', focusId: 2, doorsOpened: 4, hunters: 2 },
      { type: 'floorChange', floor: 3 },
    ] as SimEvent[]) expect(hear(ev, {}, () => false), ev.type).toBe(AT_YOUR_EAR)
  })
})

describe('news that does not say where', () => {
  it('a door is heard from where the door is', () => {
    const { vol, pan } = hear({ type: 'doorToggle', entityId: DOOR, open: true })
    expect(vol).toBe(1)
    expect(pan).toBeLessThan(-PAN_MAX * 0.9)
  })

  it('a find that is already in a pocket, from whoever has the pocket', () => {
    const near = body(2, { x: 64, y: 26 }, 1)
    expect(hear({ type: 'pickup', entityId: 777, byId: 2, itemId: 'cash' }, { entities: [ada, near] }).pan).toBeGreaterThan(PAN_MAX * 0.8)
  })

  it('and with nobody and nothing to ask, it is in the middle, as it was', () => {
    expect(hear({ type: 'pickup', entityId: 777, byId: 778, itemId: 'cash' }, { entities: [] })).toBe(AT_YOUR_EAR)
    expect(hear({ type: 'doorToggle', entityId: 777, open: true }, { self: undefined, entities: [] })).toBe(AT_YOUR_EAR)
  })
})

describe('another storey', () => {
  const above = (x: number): boolean => x < 45
  it('is not heard, however close it lies on the map, and has no side', () => {
    for (const ev of [boom(50), thump(50), { type: 'windup', x: 50, y: 26, entityId: 9 } as SimEvent]) expect(hear(ev, {}, above)).toEqual({ vol: 0, pan: 0, cut: FAR_CUT })
  })

  it('but a friend who falls there is', () => {
    const { vol, pan } = hear({ type: 'death', x: 50, y: 26, entityId: 2 }, {}, above)
    expect(vol).toBeGreaterThan(0.3)
    expect(pan).toBe(0)
  })
})

describe('nonsense', () => {
  it('before there is a picture everything is at your ear', () => {
    const blind = hearingIn({ self: ada, entities: [ada] } as unknown as RenderView, { x: 0, y: 0, w: 0, h: 0 }, () => true)
    expect(blind(boom(900))).toBe(AT_YOUR_EAR)
  })

  it('a place that is no number makes no sound that is no number', () => {
    for (const x of [NaN, Infinity, -Infinity]) {
      const { vol, pan, cut } = hear(thump(x))
      expect([vol, cut]).toEqual([0, FAR_CUT])
      expect(Math.abs(pan)).toBeLessThanOrEqual(PAN_MAX)
    }
  })
})
