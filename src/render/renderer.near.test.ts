// @vitest-environment happy-dom
//
// Odile lines up her shot. Somewhere on deck six a barrel goes up, and her hands must
// not know about it.
//
// The real GameRenderer over a fake pixi, on a deck 200 tiles long. What an event does
// to the picture and to the motor is read off the camera, the actors that are or are
// not drawn, the glow over the glass and the pulses the phone was asked for.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { HostSession } from '../app/hostSession'
import type { RenderView } from '../app/session'
import { spawnPlayer } from '../game/player'
import { STOREY_STRIDE } from '../game/levelgen/level'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type SimEvent } from '../game/types'
import type { World } from '../game/world'
import type { Container, Sprite } from 'pixi.js'
import { hapticForEvent, type HapticCmd } from './haptics'
import type { Heard } from './hearing'
import { hitstopForEvent, shakeForEvent, tintForEvent } from './juice'
import { Sound } from './sound'
import { EntityViews } from './sprites'

const glass = vi.hoisted((): { stage?: unknown; pulses: unknown[]; clock: number } => ({ pulses: [], clock: 0 }))
vi.mock('pixi.js', async (load) => {
  const pixi = (await import('./rendererTestkit')).fakePixi(await load<typeof import('pixi.js')>())
  class Application extends pixi.Application {
    constructor() {
      super()
      glass.stage = this.stage
    }
  }
  return { ...pixi, Application }
})
vi.mock('./themeLoader', async () => (await import('./rendererTestkit')).fakeThemeLoader)
vi.mock('./hapticsDriver', () => ({
  nativeHapticDriver: () => ({ isNative: () => true, now: () => glass.clock, impact: (cmd: unknown) => glass.pulses.push(cmd) }),
}))

let createRenderer: typeof import('./renderer').createRenderer
beforeAll(async () => {
  history.replaceState(null, '', '?fx=off')
  ;({ createRenderer } = await import('./renderer'))
})
afterEach(() => vi.restoreAllMocks())

const [W, H] = [200, 60]
const ME = { x: 100, y: 30 }

/** A quiet deck with the player in the middle of it, and one event at a time. */
const deck = async (me = ME, build = (w: World): World => w) => {
  const s = new HostSession(7, { sample: emptyInput })
  s.world = build(worldFromRows(walledRoom(W, H), { hostile: false }))
  s.self = spawnPlayer(s.world, 0, me.x, me.y)
  const renderer = await createRenderer(document.body)
  renderer.setLevel({ ...s.world.level, spawn: me }) // where the camera begins
  const glow = (tint: number): number => (glass.stage as Container).children.filter((c) => (c as Sprite).tint === tint).reduce((a, c) => Math.max(a, c.alpha), 0)
  const draw = (events: readonly SimEvent[] = []): void => {
    s.world.tick++
    renderer.draw({ ...s.renderView(), eventLog: undefined, events } as RenderView, 0.5, 1e-9)
  }
  for (let i = 0; i < 3; i++) draw()
  /** What one event did: the camera's jolt, the frames the actors stood, the glow, the motor. */
  const feel = (ev: SimEvent) => {
    glass.pulses.length = 0
    glass.clock += 10_000
    const shake = vi.spyOn(renderer.camera, 'shake')
    draw([ev])
    const jolt = shake.mock.calls.reduce((sum, [m]) => sum + m, 0)
    const [warm, cold] = [glow(0xff7a1a) / 0.35, glow(0x3aa0ff) / 0.3]
    const drew = vi.spyOn(EntityViews.prototype, 'update')
    let still = 0
    for (let i = 0; i < 9; i++) {
      drew.mockClear()
      renderer.draw({ ...s.renderView(), eventLog: undefined, events: [] } as RenderView, 0.5, 1e-9)
      if (!drew.mock.calls.length) still++
    }
    renderer.draw({ ...s.renderView(), eventLog: undefined, events: [] } as RenderView, 0.5, 20) // and let it fade
    vi.restoreAllMocks()
    return { jolt, still, warm, cold, pulses: [...glass.pulses] as HapticCmd[] }
  }
  const { zoom } = renderer.camera
  return { s, feel, half: { w: 800 / 2 / zoom / 32, h: 400 / 2 / zoom / 32 } }
}

const SHELL = 77 // nobody in particular
const KINDS = (x: number, y: number): SimEvent[] => [
  { type: 'explosion', x, y, radius: 2 },
  { type: 'explosion', x, y, radius: 3, element: 'frost' },
  { type: 'shatter', x, y, entityId: SHELL },
  { type: 'shock', x, y, targetId: SHELL },
  { type: 'hit', x, y, targetId: SHELL, amount: 7 },
  { type: 'hit', x, y, targetId: SHELL, amount: 40 },
  { type: 'hit', x, y, targetId: SHELL, amount: 0 },
  { type: 'death', x, y, entityId: SHELL },
  { type: 'burnDoused', x, y, entityId: SHELL, remainingTicks: 9 },
]
const NOTHING = { jolt: 0, still: 0, warm: 0, cold: 0, pulses: [] }

describe('on the glass', () => {
  it.each(KINDS(0, 0).map((ev) => [`${ev.type}${'element' in ev ? ` of ${ev.element}` : ''}${'amount' in ev ? ` for ${ev.amount}` : ''}`, ev] as const))(
    '%s is what it always was, to the last number, in the middle and in every corner',
    async (_, ev) => {
      const { feel, half } = await deck()
      const [w, h] = [half.w - 0.5, half.h - 0.5]
      for (const [dx, dy] of [[1, 1], [w, 0], [-w, 0], [0, h], [0, -h], [w, h], [-w, -h]]) {
        const got = feel({ ...ev, x: ME.x + dx, y: ME.y + dy } as SimEvent)
        const { warm, cold } = tintForEvent(ev)
        expect(got.jolt).toBe(shakeForEvent(ev, false))
        expect(got.still).toBe(hitstopForEvent(ev, false))
        expect(got.warm).toBeCloseTo(warm, 6)
        expect(got.cold).toBeCloseTo(cold, 6)
        expect(got.pulses).toEqual([hapticForEvent(ev)].filter(Boolean))
      }
    },
  )
})

describe('off it', () => {
  it('five halls away nothing of it gets through, whatever it was', async () => {
    const { feel } = await deck()
    for (const [x, y] of [[4, 30], [196, 30], [100, 2], [100, 58], [3, 3]]) for (const ev of KINDS(x, y)) expect(feel(ev), `${ev.type} at ${x},${y}`).toEqual(NOTHING)
  })

  it('just past the edge a blast is nearly all there, and halfway to nothing it is half', async () => {
    const { feel, half } = await deck()
    const at = (screens: number) => feel({ type: 'explosion', x: ME.x + half.w + 3 + screens * (2 * half.w + 2), y: ME.y, radius: 2 })
    const [edge, middle, end] = [at(0.05), at(0.5), at(0.99)]
    expect(edge.jolt).toBeCloseTo(0.95 * 0.28, 2)
    expect([edge.still, middle.still, end.still]).toEqual([4, 2, 0])
    expect(middle.jolt).toBeCloseTo(0.14, 2)
    expect(middle.warm).toBeCloseTo(0.1, 2)
    expect(end.jolt).toBeLessThan(0.004)
    expect([edge, middle, end].map((f) => f.pulses[0]?.style)).toEqual(['medium', 'light', undefined])
  })

  it('a hundred far barrels at once are still nothing, and a near one among them is one', async () => {
    const s = new HostSession(7, { sample: emptyInput })
    s.world = worldFromRows(walledRoom(W, H), { hostile: false })
    s.self = spawnPlayer(s.world, 0, ME.x, ME.y)
    const renderer = await createRenderer(document.body)
    renderer.setLevel({ ...s.world.level, spawn: ME })
    const draw = (events: SimEvent[]): number => {
      const shake = vi.spyOn(renderer.camera, 'shake').mockClear()
      s.world.tick++
      renderer.draw({ ...s.renderView(), eventLog: undefined, events } as RenderView, 0.5, 1e-9)
      return shake.mock.calls.at(-1)![0]
    }
    draw([])
    const far = Array.from({ length: 100 }, (): SimEvent => ({ type: 'explosion', x: 5, y: 5, radius: 2 }))
    expect(draw(far)).toBe(0)
    expect(draw([...far, { type: 'explosion', x: ME.x + 2, y: ME.y, radius: 2 }])).toBeCloseTo(0.28)
  })

  it('what happens to you counts in full, even on the first frame after the camera lost you', async () => {
    const { s, feel } = await deck()
    s.self.pos = { x: 6, y: 6 }
    const ev: SimEvent = { type: 'hit', x: 6, y: 6, targetId: s.self.id, amount: 30 }
    const got = feel(ev)
    expect(got.jolt).toBe(shakeForEvent(ev, true))
    expect(got.still).toBe(hitstopForEvent(ev, true))
    expect(got.pulses.map((p) => p.key)).toEqual(['hurt'])
  })

  it('the storey below lies beside this one on the map, and is still below', async () => {
    const edge = { x: STOREY_STRIDE + 2, y: 30 }
    const twoUp = (w: World): World => {
      w.level.storeys = [0, 1].map((slot) => ({ slot, z: slot })) as unknown as World['level']['storeys']
      return w
    }
    const blast: SimEvent = { type: 'explosion', x: STOREY_STRIDE - 2, y: 30, radius: 2 }
    expect((await deck(edge)).feel(blast).jolt).toBeGreaterThan(0.2)
    expect((await deck(edge, twoUp)).feel(blast)).toEqual(NOTHING)
  })
})

describe('and to the ear', () => {
  it('the synth hears where each thing was, seen from this picture', async () => {
    const { feel, half, s } = await deck()
    const at = (x: number, y = ME.y, targetId = SHELL) => {
      const ev: SimEvent = { type: 'hit', x, y, targetId, amount: 5 }
      const heard: unknown[] = []
      vi.spyOn(Sound.prototype, 'handle').mockImplementation((events, hear) => void heard.push(...events.map(hear!)))
      feel(ev)
      expect(heard).toHaveLength(1)
      return heard[0] as Heard
    }
    expect(at(ME.x)).toEqual({ vol: 1, pan: 0, cut: Infinity })
    expect(at(ME.x - half.w + 1).pan).toBeLessThan(-0.3)
    expect(at(ME.x + half.w - 1).pan).toBeGreaterThan(0.3)
    expect(at(5).vol).toBe(0)
    expect(at(5, 5, s.self.id)).toEqual({ vol: 1, pan: 0, cut: Infinity })
  })
})
