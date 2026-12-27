// @vitest-environment happy-dom
//
// Eight bells, one clang. A stutter hands the synth several ticks of events in
// one call, and a pile of the same blast must still sound like one blast.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SimEvent } from '../game/types'
import { AT_YOUR_EAR, evenOut, type Heard } from './hearing'
import { Sound } from './sound'

/** An audio clock that only counts the voices started on it. */
const voices: string[] = []
const param = () => ({ value: 0, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {}, linearRampToValueAtTime: () => {} })
const node = (kind?: string) => {
  const n = {
    gain: param(),
    frequency: param(),
    connect: (to: unknown) => to,
    start: () => kind && voices.push(kind),
    stop: () => {},
  }
  return n
}
class FakeAudio {
  state = 'running'
  currentTime = 0
  sampleRate = 100
  destination = {}
  createGain = () => node()
  createOscillator = () => node('tone')
  createBufferSource = () => node('noise')
  createBiquadFilter = () => node()
  createBuffer = (_ch: number, n: number) => ({ getChannelData: () => new Float32Array(n) })
}

let clock = 10_000
beforeEach(() => {
  voices.length = 0
  vi.stubGlobal('AudioContext', FakeAudio)
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const boom: SimEvent = { type: 'explosion', x: 0, y: 0, radius: 2 }
const crack: SimEvent = { type: 'noise', x: 0, y: 0 }

describe('a stall`s worth of events in one call', () => {
  it('eight blasts sound once', () => {
    new Sound().handle(Array<SimEvent>(8).fill(boom))
    expect(voices).toEqual(['noise'])
  })

  it('sixty mixed bangs start one voice per kind, not sixty', () => {
    new Sound().handle(Array.from({ length: 60 }, (_, i) => (i % 2 ? boom : crack)))
    expect(voices.sort()).toEqual(['noise', 'tone'])
  })

  it('and the next blast, when its turn comes, sounds again', () => {
    const s = new Sound()
    s.handle([boom, boom])
    clock += 200
    s.handle([boom])
    expect(voices).toEqual(['noise', 'noise'])
  })
})

/** A synth whose wires can be followed: what every sound went through on its way out. */
interface Wire { is: string; pan?: number; cut?: number; loud?: number; to?: Wire }
const rig = (old = false) => {
  const played: Wire[] = []
  const wire = (is: string): Wire & { connect: (to: Wire) => Wire } => {
    const w: Wire & { connect: (to: Wire) => Wire } = { is, connect: (to) => (w.to = to) }
    return w
  }
  const dial = (w: Wire, key: 'pan' | 'cut' | 'loud') => {
    const p = { ...param(), setValueAtTime: (v: number) => (w[key] ??= v) }
    Object.defineProperty(p, 'value', { set: (v: number) => (w[key] = v) })
    return p
  }
  const source = (is: string) => {
    const w = wire(is)
    return Object.assign(w, { frequency: param(), start: () => played.push(w), stop: () => {} })
  }
  class Followed extends FakeAudio {
    destination = wire('out')
    createGain = () => ((w) => Object.assign(w, { gain: dial(w, 'loud') }))(wire('gain')) as never
    createOscillator = () => source('tone') as never
    createBufferSource = () => source('noise') as never
    createBiquadFilter = () => ((w) => Object.assign(w, { frequency: dial(w, 'cut') }))(wire('filter')) as never
  }
  if (!old) Object.assign(Followed.prototype, { createStereoPanner: () => ((w) => Object.assign(w, { pan: dial(w, 'pan') }))(wire('panner')) })
  vi.stubGlobal('AudioContext', Followed)
  const s = new Sound()
  /** Each sound of a call, as the wires it runs through to the way out. */
  const play = (events: SimEvent[], hear?: (ev: SimEvent) => Heard): Wire[][] => {
    played.length = 0
    clock += 1000
    s.handle(events, hear)
    return played.map((w) => {
      const path: Wire[] = []
      for (let at: Wire | undefined = w; at; at = at.to) path.push(at)
      return path
    })
  }
  return { s, play, played }
}
const names = (path: Wire[] | undefined): string => (path ?? []).map((w) => w.is).join(' > ')
const heard = (over: Partial<Heard>) => (): Heard => ({ ...AT_YOUR_EAR, ...over })
const hit: SimEvent = { type: 'hit', x: 0, y: 0, targetId: 1, amount: 5 }
const KINDS = [
  hit,
  { type: 'death', x: 0, y: 0, entityId: 1 },
  { type: 'pickup', entityId: 1, byId: 1, itemId: 'cash' },
  { type: 'modPickup', entityId: 1, byId: 1, modId: 'heavy', weapon: 'rivetDriver', maxed: false },
  { type: 'doorToggle', entityId: 1, open: true },
  { type: 'pickStart', entityId: 1, byId: 1, ticks: 9 },
  { type: 'pickCancel', entityId: 1, byId: 1, reason: 'moved' },
  { type: 'doorBreach', entityId: 1, x: 0, y: 0 },
  boom,
  { type: 'windup', x: 0, y: 0, entityId: 1 },
  { type: 'burnDoused', x: 0, y: 0, entityId: 1, remainingTicks: 3 },
  { type: 'steam', x: 0, y: 0, entityId: 1 },
] as SimEvent[]

describe('a sound comes from where it is', () => {
  it.each(KINDS.map((ev) => [ev.type, ev] as const))('%s: in the middle through the same wires as ever, and as loud', (_, ev) => {
    const { play } = rig()
    const [plain] = play([ev])
    const [same] = play([ev], () => AT_YOUR_EAR)
    expect(names(plain)).toMatch(/^(tone|noise > filter) > gain > gain > out$/)
    expect(same!.map(({ is, loud, cut }) => [is, loud, cut])).toEqual(plain!.map(({ is, loud, cut }) => [is, loud, cut]))
  })

  it.each(KINDS.map((ev) => [ev.type, ev] as const))('%s: from the left, dull and soft', (_, ev) => {
    const { play } = rig()
    const loud = (path: Wire[] | undefined): number => path!.find((w) => w.is === 'gain')!.loud!
    const [plain] = play([ev])
    const [far] = play([ev], heard({ vol: 0.5, pan: -0.3, cut: 700 }))
    expect(names(far)).toBe(names(plain).replace('gain > gain', 'gain > filter > panner > gain'))
    expect(far!.find((w) => w.is === 'panner')!.pan).toBe(-0.3)
    expect(far!.filter((w) => w.is === 'filter').at(-1)!.cut).toBe(700)
    expect(loud(far)).toBeCloseTo(loud(plain) * 0.5 * evenOut(-0.3), 9)
  })

  it('the jingle, the klaxon and a friend back on their feet stay in the middle', () => {
    const { s, play, played } = rig()
    const left = heard({ vol: 0.5, pan: -0.3, cut: 700 })
    const all = [...play([{ type: 'missionComplete', description: '' }], left), ...play([{ type: 'stationAlert', focusId: 1, doorsOpened: 0, hunters: 1 }], left)]
    expect(all.length).toBeGreaterThan(4)
    for (const path of all) expect(names(path)).toBe('tone > gain > gain > out')
    played.length = 0
    s.revived()
    expect(played).toHaveLength(1)
  })

  it('an old browser that knows no sides plays it in the middle, no louder', () => {
    const { play } = rig(true)
    const [plain] = play([hit])
    const [side] = play([hit], heard({ pan: 0.4 }))
    expect(names(side)).toBe(names(plain))
    expect(side!.find((w) => w.is === 'gain')!.loud).toBe(plain!.find((w) => w.is === 'gain')!.loud)
  })

  it('what nobody would hear is not played, and costs nothing', () => {
    const { play } = rig()
    expect(play(KINDS, heard({ vol: 0 }))).toEqual([])
    expect(play(KINDS, heard({ vol: 0.005 }))).toEqual([])
  })
})

describe('of several at once', () => {
  const at = (x: number): SimEvent => ({ type: 'hit', x, y: 0, targetId: 1, amount: 5 })
  const byX = (ev: SimEvent): Heard => ({ vol: 1 / (1 + (ev as { x: number }).x), pan: 0.1, cut: Infinity })
  const volOf = (path: Wire[] | undefined): number => path!.find((w) => w.is === 'gain')!.loud! / 0.5 / evenOut(0.1)

  it('the nearest is the one you hear, whichever came first', () => {
    const { play } = rig()
    for (const order of [[at(9), at(1), at(4)], [at(1), at(4), at(9)], [at(4), at(9), at(1)]]) {
      const paths = play(order, byX)
      expect(paths).toHaveLength(1)
      expect(volOf(paths[0])).toBeCloseTo(0.5, 9)
    }
  })

  it('a near one does not wait for the echo of one far off', () => {
    const { s, played } = rig()
    clock += 1000
    s.handle([at(9)], byX)
    clock += 20
    s.handle([at(0)], byX)
    expect(played).toHaveLength(2)
    clock += 20
    s.handle([at(0), at(9)], byX) // but its own echo it does wait for
    expect(played).toHaveLength(2)
  })

  it('a stutter`s worth of far and near bangs is one of each kind at most', () => {
    const { play } = rig()
    expect(play(Array.from({ length: 60 }, (_, i) => (i % 2 ? boom : at(i))), (ev) => (ev.type === 'hit' ? byX(ev) : AT_YOUR_EAR))).toHaveLength(2)
  })
})
