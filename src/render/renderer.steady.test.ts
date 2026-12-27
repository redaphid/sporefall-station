// @vitest-environment happy-dom
//
// The barrel is as loud as ever. The floor just stays where it is.
//
// The real GameRenderer over a fake pixi: the same bad minute played to somebody whose
// phone asks for less motion, to somebody who chose, and to everybody else.

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Container, Sprite } from 'pixi.js'
import { HostSession } from '../app/hostSession'
import type { RenderView } from '../app/session'
import { defaultSettings, saveSettings, type GameSettings } from '../app/settings'
import { spawnPlayer } from '../game/player'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type SimEvent } from '../game/types'
import { GroupFxLayer } from './groupFx'
import { EntityViews } from './sprites'

const glass = vi.hoisted((): { stage?: unknown } => ({}))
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

let createRenderer: typeof import('./renderer').createRenderer
beforeAll(async () => {
  ;({ createRenderer } = await import('./renderer'))
})

const phone = { matches: false, addEventListener: () => {} }
const kept = new Map<string, string>()
let dice = 0
beforeEach(() => {
  phone.matches = false
  kept.clear()
  history.replaceState(null, '', '/')
  vi.stubGlobal('matchMedia', (q: string) => (q.includes('prefers-reduced-motion') ? phone : { matches: false }))
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) })
  vi.spyOn(Math, 'random').mockImplementation(() => ((dice = (dice * 16807 + 11) % 2147483647), dice / 2147483647))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const ME = { x: 100, y: 30 }
const BLAST: SimEvent = { type: 'explosion', x: ME.x + 2, y: ME.y, radius: 2 }
const mode = (): string => (window as unknown as { __fx: { mode: string } }).__fx.mode
const checkbox = (): HTMLInputElement => [...document.querySelectorAll<HTMLInputElement>('#steady')].at(-1)!

const aboard = async (chosen: Partial<GameSettings> = {}) => {
  document.body.innerHTML = ''
  if (Object.keys(chosen).length) saveSettings({ ...defaultSettings(), ...chosen })
  const s = new HostSession(7, { sample: emptyInput })
  s.world = worldFromRows(walledRoom(200, 60), { hostile: false })
  s.self = spawnPlayer(s.world, 0, ME.x, ME.y)
  const renderer = await createRenderer(document.body)
  renderer.setLevel({ ...s.world.level, spawn: ME })
  const drew = vi.spyOn(EntityViews.prototype, 'update')
  const glow = (tint: number): number => (glass.stage as Container).children.filter((c) => (c as Sprite).tint === tint).reduce((a, c) => Math.max(a, c.alpha), 0)
  const placed = vi.spyOn(renderer.camera, 'apply')
  /** One tick, drawn. Where the picture was, whether the bodies moved on, and the light of it. */
  const tick = (...events: SimEvent[]) => {
    s.world.tick++
    drew.mockClear()
    renderer.draw({ ...s.renderView(), eventLog: undefined, events } as RenderView, 0.5, 1 / 30)
    const { x, y } = placed.mock.lastCall![0].position
    return { at: [x, y].map((n) => +n.toFixed(4)), moved: drew.mock.calls.length > 0, warm: +glow(0xff7a1a).toFixed(4), red: +glow(0xd11a1a).toFixed(4), mode: mode() }
  }
  for (let i = 0; i < 3; i++) tick()
  return { renderer, tick, s }
}
/** A blast beside you that also hits you, and the twelve ticks after. */
const badMinute = async (chosen?: Partial<GameSettings>) => {
  const { tick, s } = await aboard(chosen)
  dice = 0
  const before = tick()
  const after = [tick(BLAST, { type: 'hit', x: ME.x, y: ME.y, targetId: s.self!.id, amount: 30 }), ...Array.from({ length: 12 }, () => tick())]
  return { before, after }
}
const jolted = ({ before, after }: Awaited<ReturnType<typeof badMinute>>): number => after.filter((f) => f.at.some((n, i) => n !== before.at[i])).length
const stood = ({ after }: Awaited<ReturnType<typeof badMinute>>): number => after.filter((f) => !f.moved).length

describe('with a steady picture', () => {
  it.each([
    ['the phone asks and nobody chose', true, {}],
    ['they chose it, and the phone says nothing', false, { steady: true }],
  ] as const)('%s: a blast moves nothing and stops nobody, and is as bright and as red as ever', async (_, asks, chosen) => {
    phone.matches = asks
    const calm = await badMinute(chosen)
    phone.matches = false
    kept.clear()
    const old = await badMinute()
    expect(jolted(calm)).toBe(0)
    expect(stood(calm)).toBe(0)
    expect(jolted(old)).toBeGreaterThan(5)
    expect(stood(old)).toBeGreaterThan(2)
    expect(calm.after[0].warm).toBeGreaterThan(0)
    expect(calm.after[0].red).toBeGreaterThan(0)
    expect(calm.after.map((f) => [f.warm, f.red])).toEqual(old.after.map((f) => [f.warm, f.red]))
  })

  it('there are no ripples, and what they chose for them is kept for later', async () => {
    const { renderer, tick } = await aboard({ steady: true, shaderFx: 'reduced' })
    expect(tick().mode).toBe('off')
    checkbox().click()
    expect(tick().mode).toBe('reduced')
    expect(renderer.camera.steady).toBe(false)
    checkbox().click()
    expect(tick().mode).toBe('off')
    expect(JSON.parse(kept.get('sporefall.settings')!)).toMatchObject({ steady: true, shaderFx: 'reduced' })
  })

  it('the marks and the bodies are told, and told when it is over', async () => {
    const marks = vi.spyOn(GroupFxLayer.prototype, 'update')
    const bodies = vi.spyOn(EntityViews.prototype, 'setSteady')
    const { tick } = await aboard({ steady: true })
    tick()
    expect(marks.mock.calls.every(([, , , steady]) => steady === true)).toBe(true)
    expect(bodies.mock.calls).toEqual([[true]])
    checkbox().click()
    tick()
    expect(marks.mock.lastCall![3]).toBe(false)
    expect(bodies.mock.calls).toEqual([[true], [false]])
  })

  it('a builder who names the ripples in the address still gets them', async () => {
    history.replaceState(null, '', '/?fx=full')
    const { tick } = await aboard({ steady: true })
    expect(tick().mode).toBe('full')
  })

  it('holds from the next frame when the phone changes its mind in the middle of a run, and lets go again', async () => {
    const { tick } = await aboard()
    phone.matches = true
    expect(tick(BLAST)).toMatchObject({ at: tick().at, moved: true, mode: 'off' })
    expect(document.documentElement.hasAttribute('data-steady')).toBe(true)
    phone.matches = false
    const still = tick()
    expect(still.mode).toBe('full')
    expect(tick(BLAST).at).not.toEqual(still.at)
    expect(document.documentElement.hasAttribute('data-steady')).toBe(false)
  })
})

describe('for everybody else', () => {
  it('not one number changes: this is what a blast did before there was a switch', async () => {
    const got = await badMinute()
    expect(got).toEqual(await badMinute({ steady: false }))
    phone.matches = true
    expect(got).toEqual(await badMinute({ steady: false }))
    expect(got.after.map((f) => [...f.at, +f.moved, f.warm, f.red, f.mode].join(' '))).toMatchInlineSnapshot(`
      [
        "-2786.56 -746.5623 1 0.056 0.325 full",
        "-2798.8336 -765.6925 0 0.042 0.3167 full",
        "-2806.6861 -763.6148 0 0.028 0.3083 full",
        "-2790.5985 -761.9871 0 0.014 0.3 full",
        "-2790.2684 -760.6617 0 0 0.2917 full",
        "-2806.8595 -749.6611 0 0 0.2833 full",
        "-2805.3652 -768.4599 0 0 0.275 full",
        "-2794.8217 -767.7638 1 0 0.2667 full",
        "-2803.234 -752.1103 1 0 0.2583 full",
        "-2794.7897 -757.9993 1 0 0.25 full",
        "-2795.1645 -762.3188 1 0 0.2417 full",
        "-2797.4931 -762.2272 1 0 0.2075 full",
        "-2803.7245 -758.1206 1 0 0.1475 full",
      ]
    `)
  })
})
