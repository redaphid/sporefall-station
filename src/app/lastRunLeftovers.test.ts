// @vitest-environment happy-dom
//
// Run it back. The deck is swept, the clock says nought, the doors are locked again.
// What the last crew left in the air should not be hanging there still.

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeEntity, type Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { selectedEntities } from '../game/select'
import { weaponStack } from '../game/systems/inventory'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { createWorld } from '../game/world'
import { createModSwapQueue, withModSwaps } from '../input/modSwapQueue'
import { fakeArt } from '../render/animTestkit'
import { BackbufferPipeline } from '../render/backbuffer'
import { EntityViews } from '../render/sprites'
import { createHud } from '../ui/hud'
import { createOverlay } from '../ui/overlay'
import { createPauseOverlay } from '../ui/pauseOverlay'
import { createScreens } from '../ui/screens'
import { HostSession } from './hostSession'
import { createSeat } from './seat'
import type { RenderView } from './session'

vi.mock('pixi.js', async (load) => (await import('../render/rendererTestkit')).fakePixi(await load()))
vi.mock('../render/themeLoader', async () => (await import('../render/rendererTestkit')).fakeThemeLoader)

let createRenderer: typeof import('../render/renderer').createRenderer
beforeAll(async () => void ({ createRenderer } = await import('../render/renderer')), 60_000)
beforeEach(() => void vi.stubGlobal('requestAnimationFrame', () => 1))
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const quiet = { sample: emptyInput }
const FIVE_MINUTES = 9000

describe('the air where the last run had a blast', () => {
  /** A renderer on a session, and how many waves it hands the shader each frame. */
  const picture = async () => {
    const session = new HostSession(7, quiet, undefined, 'casual')
    const renderer = await createRenderer(document.body)
    let waves = 0
    let strongest = 0
    vi.spyOn(BackbufferPipeline.prototype, 'active', 'get').mockReturnValue(true)
    vi.spyOn(BackbufferPipeline.prototype, 'render').mockImplementation(function (this: BackbufferPipeline, _t: number, n: number) {
      waves = n
      strongest = Math.max(0, ...Array.from({ length: n }, (_, i) => Math.abs(this.primB[i * 4 + 3])))
    })
    let level: RenderView['level'] | undefined
    const draw = (): number => {
      const view = session.renderView()
      if (view.level !== level) renderer.setLevel((level = view.level))
      renderer.camera.snapTo(view.self!.pos.x, view.self!.pos.y)
      renderer.draw(view, 0.5, 1 / 60)
      return waves
    }
    const bang = (): void => {
      const { x, y } = session.self.pos
      session.world.events.push({ type: 'explosion', x: x + 2, y, radius: 2 } as never)
    }
    return { session, draw, bang, strongest: () => strongest }
  }

  it.each([['Run it back', undefined], ['New Seed', 4242]] as const)('%s: is still', async (_, seed) => {
    const p = await picture()
    for (let i = 0; i < FIVE_MINUTES; i++) p.session.tick()
    p.draw()
    p.session.tick()
    p.bang()
    expect(p.draw()).toBeGreaterThan(0) // it does shake, in its own run
    expect(p.strongest()).toBeLessThanOrEqual(1.01)
    p.session.isPaused = true
    p.draw()
    p.session.restart(seed)
    for (const at of [1, 2, 30, 900]) {
      while (p.session.world.tick < at) p.session.tick()
      expect(p.draw(), `tick ${at}`).toBe(0)
    }
    p.session.tick()
    p.bang()
    expect(p.draw()).toBeGreaterThan(0) // and a blast of its own does
    expect(p.strongest()).toBeLessThanOrEqual(1.01)
  })
})

describe('a card somebody had asked for', () => {
  const asked = (): { session: HostSession; frame(): string } => {
    const [mount, ui] = [document.createElement('div'), document.createElement('div')]
    for (const l of [mount, ui]) {
      Object.defineProperties(l, { clientWidth: { value: 740 }, clientHeight: { value: 360 } })
      document.body.append(l)
    }
    const session = new HostSession(7, quiet, undefined, 'casual')
    for (let i = 0; i < FIVE_MINUTES; i++) session.tick()
    const cam = { x: 0, y: 0, zoom: 1, screenW: 740, screenH: 360 }
    const overlay = createOverlay(mount, () => cam, { cardMount: ui })
    const frame = (): string => {
      overlay.update(session.renderView())
      const el = ui.querySelector<HTMLElement>('.inspect-card')!
      return el.style.display === 'none' ? '' : el.textContent!
    }
    frame()
    const body = session.world.entities.find((e) => e.kind === 'npc' && !e.dead)!
    Object.assign(cam, { x: body.pos.x, y: body.pos.y })
    overlay.inspectAt('card', 370, 180)
    expect(selectedEntities(session.world.entities)).toHaveLength(1)
    return { session, frame }
  }

  it.each([['Run it back', undefined], ['New Seed', 4242]] as const)('%s: is put away', (_, seed) => {
    const { session, frame } = asked()
    expect(frame()).not.toBe('')
    session.isPaused = true
    expect(frame()).not.toBe('') // the menu alone does not close it
    session.restart(seed)
    for (let i = 0; i < 40; i++, session.tick()) expect(frame()).toBe('')
    expect(selectedEntities(session.world.entities)).toHaveLength(0)
  })

  it('and stays as long as it always did in the run it was asked in', () => {
    const { session, frame } = asked()
    for (let i = 0; i < 590; i++) session.tick()
    expect(frame()).not.toBe('')
    for (let i = 0; i < 20; i++) session.tick()
    expect(frame()).toBe('')
  })
})

describe('a chip picked up and never put down', () => {
  const MODS = ['frost', 'heavy', 'shock']
  const load = (s: HostSession, weapon = 'rivetDriver'): void => void (arm(s.self, weapon).mods = MODS.map((id) => ({ id, stacks: 1 })))
  const order = (s: HostSession): string => weaponStack(s.self)!.mods!.map((m) => m.id).join(' ')

  it.each([['in the next run', true], ['at the next pause', false]])('is back in its place %s', (_, restart) => {
    const swaps = createModSwapQueue()
    const s: HostSession = new HostSession(18, withModSwaps(quiet, swaps, () => !s.isPaused))
    const menu = createPauseOverlay(document.body, { onResume: () => {}, onRestart: () => {}, modSwaps: swaps })
    const step = (n: number): void => {
      for (let i = 0; i < n; i++) {
        s.tick()
        menu.update(s.isPaused, s.renderView())
      }
    }
    const pause = (on: boolean): void => {
      s.isPaused = on
      menu.update(on, s.renderView())
    }
    const chip = (i: number): void => document.querySelectorAll<HTMLButtonElement>('.sf-pause [data-role=mod-sequence] button[data-i]')[i]!.click()
    load(s)
    step(3)
    pause(true)
    chip(0)
    pause(false)
    step(100)
    if (restart) {
      s.restart()
      load(s)
      step(100)
    }
    pause(true)
    chip(2)
    pause(false)
    step(2)
    expect(order(s)).toBe('frost heavy shock') // one tap picks one up, and no more
    pause(true)
    chip(2)
    chip(0)
    pause(false)
    step(2)
    expect(order(s)).toBe('shock heavy frost')
  })

  it.each([['the next run', 'rivetDriver', true], ['another gun', 'coilRepeater', false]])('is not in the hand on %s, under the health bar', (_, weapon, restart) => {
    const swaps = createModSwapQueue()
    const s = new HostSession(18, withModSwaps(quiet, swaps))
    const hud = createHud(document.body, (a: number, b: number) => swaps.push(a, b))
    const step = (n: number): void => {
      for (let i = 0; i < n; i++) {
        s.tick()
        hud.update(s.renderView())
      }
    }
    const chip = (i: number): void => document.querySelector<HTMLButtonElement>(`button[data-i="${i}"]`)!.click()
    load(s)
    step(3)
    chip(0)
    if (restart) {
      s.restart()
      step(3)
    }
    load(s, weapon)
    step(3)
    chip(2)
    step(2)
    expect(order(s)).toBe('frost heavy shock')
    chip(0)
    step(2)
    expect(order(s)).toBe('shock heavy frost')
  })
})

describe('one press on Main menu from the seat, and thinking better of it', () => {
  const { level } = createWorld(7, 1)
  const body = (slot: number, id: number, gone = false): Entity => {
    const e = makeEntity('player', 'player', 20 + slot * 5, 20)
    e.id = id + slot
    e.health = { hp: gone ? 0 : 80, max: 100, iframes: 0 }
    if (gone) e.dead = true
    e.playerCtl = { playerId: slot, cash: 0, abilityCooldown: 0, ...(gone && { downed: { bleedTicks: 900, reviveProgress: 0 } }) } as unknown as Entity['playerCtl']
    return e
  }
  /** Bram's phone, frame by frame as main.ts has it: the seat, then the screens. */
  const bram = () => {
    const quits = vi.fn()
    const s = createScreens(document.body, undefined, undefined, undefined, undefined, quits)
    const seat = createSeat()
    let tick = 0
    let view!: RenderView
    return {
      quits,
      button: document.querySelector<HTMLButtonElement>('[data-role="gameover-main-menu"]')!,
      watching: () => view.watching?.slot,
      play(seconds: number, self: Entity, friend: Entity, over: Partial<RenderView> = {}): void {
        for (let i = 0; i < seconds * 10; i++) {
          const entities = [friend, self].filter((e) => !e.dead)
          const drawn = { entities, events: [], tick: (tick += 3), runEpoch: 1, level, floor: 2, missionText: '', missionComplete: false, gameOver: false, alarm: 0, self, ...over } as unknown as RenderView
          const watching = seat.look(drawn, 0.1, new Set(), s.asking)
          s.update((view = { ...drawn, ...(watching && { watching }) }))
        }
      },
    }
  }

  it('is forgotten when the host runs it back: the next fall has its seat, and one press asks', () => {
    const p = bram()
    p.play(6, body(1, 100, true), body(0, 100))
    expect(p.watching()).toBe(0)
    p.button.click()
    p.play(1, body(1, 100, true), body(0, 100))
    expect(p.button.textContent).toContain('Press again') // while he sits there, it stands
    p.play(60, body(1, 200), body(0, 200), { runEpoch: 2, floor: 1 })
    expect(p.button.textContent).toBe('Main menu')
    p.play(30, body(1, 200, true), body(0, 200), { runEpoch: 2, floor: 1 })
    expect(p.watching()).toBe(0)
    p.button.click()
    expect(p.quits).not.toHaveBeenCalled()
    p.button.click()
    expect(p.quits).toHaveBeenCalledTimes(1)
  })

  it('and when the last friend falls: the last screen asks anew', () => {
    const p = bram()
    p.play(6, body(1, 100, true), body(0, 100))
    p.button.click()
    const over = (): void => p.play(1, body(1, 100, true), body(0, 100, true), { gameOver: true })
    over()
    p.button.click()
    expect(p.quits).not.toHaveBeenCalled()
    over()
    p.button.click() // and it waits for the answer
    expect(p.quits).toHaveBeenCalledTimes(1)
  })
})

describe('the same number on another body', () => {
  /** The first second of a fight at tick 300, as the frames of its sprite. */
  const secondRun = (after: boolean): string[] => {
    const views = new EntityViews(fakeArt({ mutant: { draw: 4, attack: 4, aim: 2, fidget: 6 } }))
    const run = (from: number, to: number, fight: [number, number], hits?: number): string[] => {
      const w = worldFromRows(walledRoom(24, 14), { seed: 5 })
      const e = spawnNpc(w, 'mutant', 12, 7)
      views.setLevel(w.level)
      const seen: string[] = []
      for (let tick = from; tick <= to; tick++) {
        e.ai!.mode = (tick >= fight[0] && tick < fight[1] ? 'aggro' : 'idle') as never
        e.combat!.cooldown = tick === hits ? 20 : Math.max(0, e.combat!.cooldown - 1)
        views.update([e], 0, tick, 1, [])
        const shown = (views as unknown as { views: Map<number, { sprite: { texture: { label?: string } } }> }).views.get(e.id)!.sprite.texture.label!
        seen.push(`${tick}:${shown.split('.')[2]}`)
      }
      return seen
    }
    if (after) run(5700, 6000, [5800, 5950], 5900)
    return run(1, 6000, [300, 500])
  }

  it('draws its weapon as if nobody had ever been there, and never at nothing', () => {
    const fresh = secondRun(false)
    expect(fresh).toContain('300:draw')
    expect(fresh).not.toContain('5800:draw')
    expect(secondRun(true)).toEqual(fresh)
  })
})
