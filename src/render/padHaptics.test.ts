// "It's only broken if it hums and nothing hit you," says the technician, and hands the
// controller back.

import { describe, expect, it, vi } from 'vitest'
import { defaultSettings, type GameSettings } from '../app/settings'
import type { PadInHand } from '../input/padsInHand'
import type { SimEvent } from '../game/types'
import { createPadHaptics, feltInHand } from './padHaptics'

const body = (slot: number, id: number, x: number, y = 5) => ({ id, pos: { x, y }, playerCtl: { playerId: slot } })
const ODILE = body(0, 7, 10)
const BRAM = body(1, 8, 30)
const HOB = body(2, 9, 10.5) // on another phone

const motor = (over: object = {}) => ({
  playEffect: vi.fn<(type: string, p?: GamepadEffectParameters) => Promise<GamepadHapticsResult>>(() => Promise.resolve('complete')),
  reset: vi.fn(() => Promise.resolve('complete' as GamepadHapticsResult)),
  ...over,
})
type Fake = ReturnType<typeof motor>

const sofa = (over: Partial<GameSettings> = {}) => {
  const settings = { ...defaultSettings(), ...over }
  const clock = { t: 1000 }
  const [a, b] = [motor(), motor()]
  const hands: PadInHand[] = [
    { pad: 0, slot: 0, motor: a },
    { pad: 3, slot: 1, motor: b },
  ]
  const hums = createPadHaptics(() => settings, () => clock.t)
  hums.hold(hands)
  const happens = (...events: SimEvent[]): void => hums.handle({ entities: [ODILE, BRAM, HOB] as never, events })
  return { settings, clock, a, b, hands, hums, happens }
}
const plays = (m: Fake) => m.playEffect.mock.calls.map(([, p]) => p!)

const hit = (targetId: number, amount = 10): SimEvent => ({ type: 'hit', x: 10, y: 5, targetId, amount })
const blast = (x: number, radius = 2, y = 5): SimEvent => ({ type: 'explosion', x, y, radius })

describe('whose hit was that', () => {
  it('is known by the hands it hit, and by no others', () => {
    const { a, b, happens } = sofa()
    happens(hit(BRAM.id))
    expect(a.playEffect).not.toHaveBeenCalled()
    expect(b.playEffect).toHaveBeenCalledTimes(1)
    expect(b.playEffect.mock.calls[0][0]).toBe('dual-rumble')
  })

  it('both at once: both, each their own', () => {
    const { a, b, happens } = sofa({ hapticsIntensity: 1 })
    happens(hit(ODILE.id, 5), hit(BRAM.id, 40))
    expect(plays(a)).toHaveLength(1)
    expect(plays(b)).toHaveLength(1)
    expect(plays(b)[0].strongMagnitude!).toBeGreaterThan(plays(a)[0].strongMagnitude!)
    expect(plays(b)[0].duration!).toBeGreaterThan(plays(a)[0].duration!)
  })

  it.each<[string, SimEvent]>([
    ['a shot of theirs that lands', hit(500)],
    ['a hit on a friend on another phone', hit(HOB.id, 90)],
    ['the friend beside them who falls', { type: 'death', x: 10, y: 5, entityId: HOB.id }],
    ['a foe who falls', { type: 'death', x: 10, y: 5, entityId: 500, force: 100 }],
    ['a foe in an electric puddle', { type: 'shock', x: 10, y: 5, targetId: 500, amount: 9 }],
    ['somebody else’s pickup', { type: 'pickup', entityId: 3, byId: HOB.id, itemId: 'medkit' }],
    ['somebody else’s mod', { type: 'modPickup', entityId: 3, byId: HOB.id, modId: 'heavy', weapon: 'rivetDriver', maxed: false }],
    ['somebody else’s roll', { type: 'roll', x: 10, y: 5, entityId: HOB.id }],
    ['a tap that did nothing', hit(ODILE.id, 0)],
    ['a door', { type: 'doorToggle', entityId: 3, open: true }],
    ['a noise', { type: 'noise', x: 10, y: 5 }],
  ])('%s is nothing to their hands', (_, ev) => {
    const { a, b, happens } = sofa()
    happens(ev)
    expect(a.playEffect).not.toHaveBeenCalled()
    expect(b.playEffect).not.toHaveBeenCalled()
  })

  it.each<[string, SimEvent]>([
    ['a fall', { type: 'death', x: 10, y: 5, entityId: ODILE.id }],
    ['an electric puddle', { type: 'shock', x: 10, y: 5, targetId: ODILE.id, amount: 3 }],
    ['a mod', { type: 'modPickup', entityId: 3, byId: ODILE.id, modId: 'heavy', weapon: 'rivetDriver', maxed: false }],
    ['a medkit', { type: 'pickup', entityId: 3, byId: ODILE.id, itemId: 'medkit' }],
    ['a fire rolled out', { type: 'burnDoused', x: 10, y: 5, entityId: ODILE.id, remainingTicks: 0 }],
  ])('%s of their own is', (_, ev) => {
    const { a, b, happens } = sofa()
    happens(ev)
    expect(a.playEffect).toHaveBeenCalledTimes(1)
    expect(b.playEffect).not.toHaveBeenCalled()
  })

  it('a fall is the longest of them', () => {
    const { a, clock, happens } = sofa()
    happens(hit(ODILE.id, 99))
    clock.t += 5000
    happens({ type: 'death', x: 10, y: 5, entityId: ODILE.id })
    const [blow, fall] = plays(a)
    expect(fall.duration!).toBeGreaterThan(blow.duration!)
  })

  it('the station turning on them is for everybody', () => {
    const { a, b, happens } = sofa()
    happens({ type: 'stationAlert', focusId: ODILE.id, doorsOpened: 9, hunters: 4 })
    expect(a.playEffect).toHaveBeenCalledTimes(1)
    expect(b.playEffect).toHaveBeenCalledTimes(1)
  })
})

describe('a blast', () => {
  it('reaches whoever stands beside it, and not the far end of the deck', () => {
    const { a, b, happens } = sofa()
    happens(blast(12))
    expect(plays(a)).toHaveLength(1)
    expect(plays(b)).toHaveLength(0)
  })

  it('reaches both when it goes off between them', () => {
    const { a, b, happens } = sofa()
    happens(blast(20, 5))
    expect(plays(a)).toHaveLength(1)
    expect(plays(b)).toHaveLength(1)
  })

  it('is less and less with every step away, and never more', () => {
    const near = feltInHand(ODILE)
    const felt = Array.from({ length: 60 }, (_, i) => near(blast(ODILE.pos.x + i / 2)))
    expect(felt[0]).toBe(1)
    expect(felt.at(-1)).toBe(0)
    felt.reduce((was, is) => (expect(is).toBeLessThanOrEqual(was), is))
    expect(felt.every((f) => f >= 0 && f <= 1)).toBe(true)
  })

  it('is measured from its edge: a big one is felt further off', () => {
    const near = feltInHand(ODILE)
    expect(near(blast(20, 1))).toBeLessThan(near(blast(20, 6)))
    expect(near(blast(22, 1))).toBe(0)
  })

  it('counts up and down as well as across', () => {
    const near = feltInHand(ODILE)
    expect(near(blast(ODILE.pos.x, 1, ODILE.pos.y + 7))).toBeCloseTo(near(blast(ODILE.pos.x + 7, 1)))
  })

  it('on another storey is another world, however close the numbers', () => {
    const edge = body(0, 7, 79.5)
    const apart = (p: number, q: number) => Math.floor(p / 80) !== Math.floor(q / 80)
    expect(feltInHand(edge, apart)(blast(80.5))).toBe(0)
    expect(feltInHand(edge, apart)(blast(78.5))).toBe(1)
    expect(feltInHand(edge)(blast(80.5))).toBe(1)
  })

  it('nowhere at all is nowhere near', () => {
    expect(feltInHand(ODILE)(blast(NaN))).toBe(0)
    expect(feltInHand(ODILE)(blast(Infinity))).toBe(0)
  })

  it('a frozen foe that shatters is felt like one, close by', () => {
    const near = feltInHand(ODILE)
    expect(near({ type: 'shatter', x: 11, y: 5, entityId: 3 })).toBe(1)
    expect(near({ type: 'shatter', x: 40, y: 5, entityId: 3 })).toBe(0)
  })
})

describe('one motor', () => {
  it.each([1, 10, 90])('a hail of hits of %i does not queue up: one hum at a time', (amount) => {
    const { a, clock, happens } = sofa()
    for (let i = 0; i < 60; i++) {
      happens(hit(ODILE.id, amount), hit(ODILE.id, amount), hit(ODILE.id, amount))
      clock.t += 1000 / 60
    }
    // A second of it. Not sixty, not a hundred and eighty.
    expect(plays(a).length).toBeLessThanOrEqual(12)
    expect(plays(a).length).toBeGreaterThanOrEqual(5)
  })

  it('a scratch does not cut a blast short, and is felt again once it is over', () => {
    const { a, clock, happens } = sofa()
    happens(blast(10))
    clock.t += 100
    happens(hit(ODILE.id, 1))
    expect(plays(a)).toHaveLength(1)
    clock.t += 1000
    happens(hit(ODILE.id, 1))
    expect(plays(a)).toHaveLength(2)
  })

  it('a heavy blow is felt right after a scratch, and through it', () => {
    const { a, clock, happens } = sofa({ hapticsIntensity: 1 })
    happens(hit(ODILE.id, 1))
    clock.t += 1000 / 30
    happens(hit(ODILE.id, 50))
    expect(plays(a)).toHaveLength(2)
    expect(plays(a)[1].strongMagnitude!).toBeGreaterThan(plays(a)[0].strongMagnitude!)
  })

  it('a fall right after a heavy blow is felt to its end', () => {
    const { a, clock, happens } = sofa()
    happens(hit(ODILE.id, 50))
    clock.t += 1000 / 30
    happens({ type: 'death', x: 10, y: 5, entityId: ODILE.id })
    expect(plays(a)).toHaveLength(2)
  })

  it('the heaviest of one moment is the one that is felt', () => {
    const { a, happens } = sofa({ hapticsIntensity: 1 })
    happens({ type: 'pickup', entityId: 3, byId: ODILE.id, itemId: 'medkit' }, blast(10), hit(ODILE.id, 1))
    expect(plays(a)).toHaveLength(1)
    expect(plays(a)[0].strongMagnitude!).toBeGreaterThan(0.8)
  })

  it('two motors keep their own time', () => {
    const { a, b, clock, happens } = sofa()
    happens(blast(10))
    clock.t += 60
    happens(hit(BRAM.id, 1))
    expect(plays(a)).toHaveLength(1)
    expect(plays(b)).toHaveLength(1)
  })

  it('never asks for more than a motor has', () => {
    const { a, clock, happens } = sofa({ hapticsIntensity: 1 })
    for (const ev of [hit(7, 1), hit(7, 1e9), blast(10, 99), { type: 'death', x: 0, y: 0, entityId: 7 } as SimEvent]) {
      happens(ev)
      clock.t += 5000
    }
    for (const { strongMagnitude: s, weakMagnitude: w, duration: d } of plays(a)) {
      expect(s).toBeGreaterThanOrEqual(0)
      expect(s).toBeLessThanOrEqual(1)
      expect(w).toBeGreaterThan(0)
      expect(w).toBeLessThanOrEqual(1)
      expect(Number.isInteger(d)).toBe(true)
      expect(d).toBeLessThan(500)
    }
  })
})

describe('the switch', () => {
  it('off is off', () => {
    const { a, happens } = sofa({ hapticsEnabled: false })
    happens(hit(ODILE.id, 50))
    expect(a.playEffect).not.toHaveBeenCalled()
  })

  it('no strength is off as well', () => {
    const { a, happens } = sofa({ hapticsIntensity: 0 })
    happens(hit(ODILE.id, 50))
    expect(a.playEffect).not.toHaveBeenCalled()
  })

  it('works at once, in the middle of a run', () => {
    const { a, settings, clock, happens } = sofa()
    settings.hapticsEnabled = false
    happens(hit(ODILE.id, 50))
    settings.hapticsEnabled = true
    clock.t += 1000
    happens(hit(ODILE.id, 50))
    expect(a.playEffect).toHaveBeenCalledTimes(1)
  })

  it('half the strength is half as strong', () => {
    const [whole, half] = [sofa({ hapticsIntensity: 1 }), sofa({ hapticsIntensity: 0.5 })]
    for (const s of [whole, half]) s.happens(hit(ODILE.id, 50))
    expect(plays(half.a)[0].strongMagnitude).toBeCloseTo(plays(whole.a)[0].strongMagnitude! / 2)
    expect(plays(half.a)[0].weakMagnitude).toBeCloseTo(plays(whole.a)[0].weakMagnitude! / 2)
    expect(plays(half.a)[0].duration).toBe(plays(whole.a)[0].duration)
  })
})

describe('put down', () => {
  it('what still hums stops when the card comes up, on every controller', () => {
    const { a, b, hums, happens } = sofa()
    happens(hit(ODILE.id, 50))
    hums.hold([])
    expect(a.reset).toHaveBeenCalledTimes(1)
    expect(b.reset).not.toHaveBeenCalled() // it was not humming
    happens(hit(ODILE.id, 50))
    expect(a.playEffect).toHaveBeenCalledTimes(1)
  })

  it('and is asked only once, however long the card stays', () => {
    const { a, hums, happens } = sofa()
    happens(hit(ODILE.id, 50))
    for (let i = 0; i < 100; i++) hums.hold([])
    expect(a.reset).toHaveBeenCalledTimes(1)
  })

  it('one that has hummed itself out is left alone', () => {
    const { a, clock, hums, happens } = sofa()
    happens(hit(ODILE.id, 50))
    clock.t += 2000
    hums.hold([])
    expect(a.reset).not.toHaveBeenCalled()
  })

  it('only the one that was put down stops', () => {
    const { a, b, hands, hums, happens } = sofa()
    happens(hit(ODILE.id, 50), hit(BRAM.id, 50))
    hums.hold([hands[1]])
    expect(a.reset).toHaveBeenCalledTimes(1)
    expect(b.reset).not.toHaveBeenCalled()
  })

  it('and hums again at the first hit after the card', () => {
    const { a, hands, hums, happens } = sofa()
    happens(hit(ODILE.id, 50))
    hums.hold([])
    hums.hold(hands)
    happens(hit(ODILE.id, 1))
    expect(a.playEffect).toHaveBeenCalledTimes(2)
  })

  it('goes with the controller when the players swap seats', () => {
    const { a, b, hands, hums, happens } = sofa()
    hums.hold([{ ...hands[0], slot: 1 }, { ...hands[1], slot: 0 }])
    happens(hit(ODILE.id, 50))
    expect(a.playEffect).not.toHaveBeenCalled()
    expect(b.playEffect).toHaveBeenCalledTimes(1)
  })

  it('a new sight of the same controller is used: browsers hand out a new one each look', () => {
    const { a, hands, hums, happens } = sofa()
    const fresh = motor()
    hums.hold([{ ...hands[0], motor: fresh }])
    happens(hit(ODILE.id, 50))
    expect(a.playEffect).not.toHaveBeenCalled()
    expect(fresh.playEffect).toHaveBeenCalledTimes(1)
  })

  it('says whose hands feel it already', () => {
    const { hums, hands } = sofa()
    expect([0, 1, 2, undefined].map(hums.holds)).toEqual([true, true, false, false])
    hums.hold([hands[1]])
    expect([0, 1].map(hums.holds)).toEqual([false, true])
  })
})

it('Run it back: the last blow of every run is felt, and nothing behind any last screen', () => {
  const { a, clock, hands, hums, happens } = sofa()
  for (let run = 1; run <= 3; run++) {
    hums.hold(hands, false)
    hums.hold(hands, true) // the frame that brings the last screen brings the blow
    happens(hit(ODILE.id, 50))
    expect(a.playEffect).toHaveBeenCalledTimes(run)
    hums.hold(hands, true)
    happens(hit(ODILE.id, 50))
    clock.t += 5000
    happens(hit(ODILE.id, 50))
    expect(a.playEffect).toHaveBeenCalledTimes(run)
  }
  expect(a.reset).not.toHaveBeenCalled() // each rang out
})

describe('a motor that will not', () => {
  const broken: [string, object][] = [
    ['throws', { playEffect: vi.fn(() => { throw new TypeError('no such effect') }) }],
    // No spy: a spy catches what it hands on.
    ['refuses', { playEffect: () => Promise.reject(new DOMException('gone', 'InvalidStateError')) }],
    ['answers with nothing at all', { playEffect: vi.fn(() => undefined) }],
    ['cannot be stopped', { reset: undefined }],
    ['throws when it is stopped', { reset: vi.fn(() => { throw new Error('unplugged') }) }],
  ]
  it.each(broken)('%s: the game goes on, and so does the other one', async (_, over) => {
    const lost = vi.fn()
    process.on('unhandledRejection', lost)
    const { b, hands, hums, happens } = sofa()
    hums.hold([{ ...hands[0], motor: motor(over) as never }, hands[1]])
    expect(() => {
      happens(hit(ODILE.id, 50), hit(BRAM.id, 50))
      hums.hold([])
    }).not.toThrow()
    await new Promise((r) => setTimeout(r, 5))
    process.off('unhandledRejection', lost)
    expect(lost).not.toHaveBeenCalled()
    expect(b.playEffect).toHaveBeenCalledTimes(1)
  })

  it('a player who is not on this floor any more hums for nobody', () => {
    const { hums, a, hands } = sofa()
    hums.hold(hands)
    expect(() => hums.handle({ entities: [], events: [hit(ODILE.id, 50)] })).not.toThrow()
    expect(a.playEffect).not.toHaveBeenCalled()
  })
})

describe('choosing how strong', () => {
  const pad = (pressed: number[] = [], over: object = {}, axes = [0, 0, 0, 0]) => {
    const m = motor()
    return { m, connected: true, axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })), vibrationActuator: m, ...over } as unknown as Gamepad & { m: Fake }
  }
  const [LEFT, A] = [14, 0]

  it('is felt on the controller it is chosen with, and on no other', () => {
    const { hums } = sofa({ hapticsIntensity: 0.5 })
    const [mine, theirs] = [pad([LEFT]), pad()]
    expect(hums.tryOut([theirs, null, mine])).toBe(true)
    expect(theirs.m.playEffect).not.toHaveBeenCalled()
    expect(plays(mine.m)).toEqual([{ duration: 170, strongMagnitude: 0.45, weakMagnitude: 0.4 }])
  })

  it('by the stick as well', () => {
    const { hums } = sofa()
    const [stick, still] = [pad([], {}, [-0.9, 0, 0, 0]), pad([], {}, [0.1, 0, 0, 0])]
    expect(hums.tryOut([stick, still])).toBe(true)
    expect([stick.m, still.m].map((m) => m.playEffect.mock.calls.length)).toEqual([1, 0])
  })

  it('with a finger or a mouse, every controller there is says it, and so may the phone', () => {
    const { hums } = sofa()
    const all = [pad(), pad()]
    expect(hums.tryOut(all)).toBe(false)
    expect(all.map((p) => p.m.playEffect.mock.calls.length)).toEqual([1, 1])
  })

  it('every step is felt, however soon it comes after the last', () => {
    const { hums, settings } = sofa()
    const mine = pad([LEFT])
    for (const s of [0.6, 0.5, 0.4]) {
      settings.hapticsIntensity = s
      hums.tryOut([mine])
    }
    const strong = plays(mine.m).map((p) => p.strongMagnitude!)
    expect(strong).toHaveLength(3)
    expect(strong).toEqual([...strong].sort((x, y) => y - x))
  })

  it('all the way down there is nothing to feel, and switched off neither', () => {
    for (const over of [{ hapticsIntensity: 0 }, { hapticsEnabled: false }]) {
      const { hums } = sofa(over)
      const mine = pad([LEFT])
      expect(hums.tryOut([mine])).toBe(true) // it was this one all the same
      expect(mine.m.playEffect).not.toHaveBeenCalled()
    }
  })

  it('one without a motor, one that was pulled out, one that says no: no matter', () => {
    const { hums } = sofa()
    const no = () => Promise.reject(new Error('no such effect'))
    const gone = pad([LEFT], { connected: false })
    expect(hums.tryOut([pad([A], { vibrationActuator: null }), pad([A], { vibrationActuator: undefined }), pad([A], { vibrationActuator: {} }), pad([A], { vibrationActuator: { playEffect: no } })])).toBe(true)
    expect(hums.tryOut([gone])).toBe(false)
    expect(gone.m.playEffect).not.toHaveBeenCalled()
    expect(hums.tryOut([])).toBe(false)
  })

  it('does not count as a hit: the next real one is felt', () => {
    const { a, hums, happens } = sofa()
    hums.tryOut([pad([LEFT], { vibrationActuator: a })])
    happens(hit(ODILE.id, 1))
    expect(a.playEffect).toHaveBeenCalledTimes(2)
  })
})
