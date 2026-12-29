// @vitest-environment happy-dom
// The film goes back in time, and the picture has to come along. Marlo watched the end on
// deck five: in the film the lights were out from the first frame. "They went out later
// than that," Marlo said. "I was standing there."
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { spawnPlayer } from '../game/player'
import { playerSpawnPoint } from '../game/spawnPlacement'
import { emptyInput, type InputCmd } from '../game/types'
import { createWorld, tickWorld, type World } from '../game/world'
import { blackoutInForce } from '../game/systems/complexDirector'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import type { DistortionPool } from '../render/distortion'
import { createEventLog } from './eventLog'
import { createReels } from './reels'
import { createTape, type Taped } from './tape'
import type { RenderView } from './session'
import { worldView } from './worldView'

/** What the real renderer has of the blackout, each time it asks; and its ripples. */
const seen = vi.hoisted((): { dark: { wing: number } | null; pool?: DistortionPool } => ({ dark: null }))
vi.mock('pixi.js', async (load) => (await import('../render/rendererTestkit')).fakePixi(await load()))
vi.mock('../render/themeLoader', async () => (await import('../render/rendererTestkit')).fakeThemeLoader)
vi.mock('../render/complexLook', async (load) => {
  const real = await load<typeof import('../render/complexLook')>()
  return { ...real, updateDarkWing: (...a: Parameters<typeof real.updateDarkWing>) => (seen.dark = real.updateDarkWing(...a)) }
})
vi.mock('../render/distortion', async (load) => {
  const real = await load<typeof import('../render/distortion')>()
  return {
    ...real,
    DistortionPool: class extends real.DistortionPool {
      constructor() {
        super()
        seen.pool = this
      }
    },
  }
})
let createRenderer: typeof import('../render/renderer').createRenderer
beforeAll(async () => {
  ;({ createRenderer } = await import('../render/renderer'))
})

/** A run that ends on floor three, with the lights going out `before` ticks ahead of
 * that; and "See it again" pressed `after` ticks later. Told: in how many ticks of the
 * film the picture and the station disagree about the lights. */
const blackout = async (before: number, after: number) => {
  const set = (): World => {
    const w = createWorld(3, 3)
    const at = playerSpawnPoint(w.level, 0)
    const me = spawnPlayer(w, 0, at.x, at.y)
    w.revivesLeft = 0
    me.health = { hp: 60, max: 120, iframes: 0 }
    tickWorld(w, new Map())
    me.fx = { burning: { until: 1e6 } } as never
    return w
  }
  const [dry, w] = [set(), set()]
  while (!dry.gameOver && dry.tick < 3000) tickWorld(dry, new Map([[0, emptyInput()]]))
  expect(dry.gameOver).toBe(true)
  const end = dry.tick
  w.director!.nextLightsAt = end - before
  w.director!.nextVentAt = 1e9

  const renderer = await createRenderer(document.body)
  renderer.setLevel(w.level)
  const host: Taped = { world: w }
  const tape = createTape(host)
  const log = createEventLog()
  const self = w.entities.find((e) => e.playerCtl)!
  const tick = (): void => {
    const inputs = new Map<number, InputCmd>([[0, emptyInput()]])
    host.onTickInputs!(inputs)
    tickWorld(w, inputs)
    tape.afterTick()
    log.afterTick(w.tick, w.events)
    renderer.draw({ ...worldView(w), runEpoch: 1, self, eventLog: log.entries } as RenderView, 0.5, 1 / 30)
  }
  const really = new Map<number, boolean>()
  while (!w.gameOver && w.tick < 3000) {
    tick()
    really.set(w.tick, !!seen.dark)
  }
  expect(w.tick).toBe(end)
  for (let i = 0; i < after; i++) tick()

  let watch: (() => void) | undefined
  const wrong: number[] = []
  let ticks = 0
  const reels = createReels({
    film: () => tape.film,
    offer: (f) => void (watch = f),
    camera: renderer.camera,
    glass: () => ({ w: 1, ui: 1 }),
    worldToScreen: renderer.worldToScreen,
    headOf: renderer.overHead,
    draw: (view, alpha, dt) => {
      renderer.draw(view, alpha, dt)
      if (!really.has(view.tick)) return
      ticks++
      if (really.get(view.tick) !== !!seen.dark) wrong.push(view.tick - end)
    },
    begins() {},
    ends() {},
    screen: { running: false, start() {}, frame() {}, end() {} },
  })
  for (let i = 0; i < 2000 && !watch; i++) reels.develop(1 / 60)
  expect(watch).toBeDefined()
  watch!()
  while (reels.show(1 / 30));
  expect(ticks).toBeGreaterThan(200)
  return { wrong: wrong.length, from: wrong[0], to: wrong.at(-1) }
}

describe('the lights in the film are those of the run', () => {
  it('no blackout near it: they agree', async () => {
    expect((await blackout(-5000, 60)).wrong).toBe(0)
  })
  it('they went out four seconds before the end; pressed two seconds after it', async () => {
    expect((await blackout(120, 60)).wrong).toBe(0)
  })
  it('they went out a little before the film begins; pressed when they are on again', async () => {
    expect((await blackout(330, 90)).wrong).toBe(0)
  })
})

describe('somebody comes into a dark wing', () => {
  const dark = async () => {
    const w = createWorld(3, 3)
    const at = playerSpawnPoint(w.level, 0)
    const me = spawnPlayer(w, 0, at.x, at.y)
    me.health = { hp: 1e6, max: 1e6, iframes: 0 }
    tickWorld(w, new Map())
    w.director!.nextLightsAt = w.tick + 1
    for (let i = 0; i < 40; i++) tickWorld(w, new Map())
    expect(blackoutInForce(w)).toBeDefined()
    const renderer = await createRenderer(document.body)
    renderer.setLevel(w.level)
    /** `less`: what this one's view does not have at all. */
    const see = (over: Partial<RenderView>, self = me, less: (keyof RenderView)[] = []): boolean => {
      const view = { ...worldView(w), runEpoch: 1, self, ...over } as RenderView
      for (const key of less) delete view[key]
      renderer.draw(view, 0.5, 1 / 30)
      return !!seen.dark
    }
    return { w, see }
  }

  it('a saved run, opened again: nobody says it twice, and it is dark', async () => {
    const { w, see } = await dark()
    const again = deserializeWorld(serializeWorld(w), w.level)
    expect(again.events.some((e) => e.type === 'lightsOut')).toBe(false)
    expect(see({ ...worldView(again) }, again.entities.find((e) => e.playerCtl)!)).toBe(true)
    while (blackoutInForce(again)) tickWorld(again, new Map())
    expect(see({ ...worldView(again) }, again.entities.find((e) => e.playerCtl)!)).toBe(false)
  })

  it('a guest has only what was said, and that is enough', async () => {
    const { w, see } = await dark()
    const told = blackoutInForce(w)!
    const guest = (tick: number, events: RenderView['events'] = []): boolean => see({ tick, simTick: tick, events }, undefined, ['blackout'])
    expect(guest(w.tick)).toBe(false)
    expect(guest(w.tick + 1, [told])).toBe(true)
    expect(guest(w.tick + 2)).toBe(true)
    expect(guest(told.until)).toBe(false)
  })
})

describe('the air in the film', () => {
  it('a barrel that goes up behind the card does not bend what came before it', async () => {
    const w = createWorld(3, 3)
    const at = playerSpawnPoint(w.level, 0)
    const self = spawnPlayer(w, 0, at.x, at.y)
    const renderer = await createRenderer(document.body)
    renderer.setLevel(w.level)
    const draw = (tick: number, runEpoch: number, events: RenderView['events'] = []): number => {
      renderer.draw({ ...worldView(w), tick, runEpoch, events, self } as RenderView, 0.5, 1 / 30)
      return seen.pool!.list().length
    }
    const blast: RenderView['events'] = [{ type: 'explosion', x: at.x + 2, y: at.y, radius: 2 }]
    draw(1059, 1)
    expect(draw(1060, 1, blast)).toBeGreaterThan(0)
    expect(draw(1063, 1)).toBeGreaterThan(0)
    // The film, and then "Run it back": each begins with still air.
    expect(draw(760, -1)).toBe(0)
    expect(draw(761, -1, blast)).toBeGreaterThan(0)
    expect(draw(1, 2)).toBe(0)
  })
})
