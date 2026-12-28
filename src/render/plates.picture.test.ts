// @vitest-environment happy-dom
//
// The same shot at two of them, side by side, drawn by the real renderer: one goes
// white, and one does not so much as blink.

import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Graphics, Sprite } from 'pixi.js'
import { HostSession } from '../app/hostSession'
import type { RenderView } from '../app/session'
import { defaultSettings, saveSettings } from '../app/settings'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { applyDamage } from '../game/systems/combat'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { EffectsLayer } from './effects'
import { SKID } from './plates'
import { EntityViews } from './sprites'

const glass = vi.hoisted((): { made: unknown[] } => ({ made: [] }))
vi.mock('pixi.js', async (load) => {
  const pixi = (await import('./rendererTestkit')).fakePixi(await load<typeof import('pixi.js')>())
  class Watched extends pixi.Graphics {
    constructor(...a: ConstructorParameters<typeof pixi.Graphics>) {
      super(...a)
      glass.made.push(this)
    }
  }
  return { ...pixi, Graphics: Watched }
})
vi.mock('./themeLoader', async () => (await import('./rendererTestkit')).fakeThemeLoader)

let createRenderer: typeof import('./renderer').createRenderer
beforeAll(async () => {
  ;({ createRenderer } = await import('./renderer'))
}, 60_000)

const WHITE = 0xffffff
const fills = (g: Graphics): number[] => g.context.instructions.map((i) => (i.data as { style: { color: number } }).style.color)

const aboard = async (steady = false) => {
  document.body.innerHTML = ''
  localStorage.clear()
  saveSettings({ ...defaultSettings(), steady })
  glass.made.length = 0
  const s = new HostSession(7, { sample: emptyInput })
  s.world = worldFromRows(walledRoom(40, 20), { hostile: false })
  s.self = spawnPlayer(s.world, 0, 10.5, 10.5)
  const brute = spawnNpc(s.world, 'brute', 14.5, 8.5)
  const mutant = spawnNpc(s.world, 'mutant', 14.5, 12.5)
  const renderer = await createRenderer(document.body)
  renderer.setLevel({ ...s.world.level, spawn: { x: 10.5, y: 10.5 } })
  const sparks = vi.spyOn(EffectsLayer.prototype, 'spawn')
  const views = vi.spyOn(EntityViews.prototype, 'update')
  /** One tick, drawn; `blow` lands on that body as the tick ends, as the sim has it. */
  const tick = (blow?: Entity) => {
    sparks.mockClear()
    s.world.events.length = 0
    if (blow) applyDamage(s.world, blow, 14, 10.5, blow.pos.y, 0, s.self.id)
    s.world.tick++
    renderer.draw({ ...s.renderView(), eventLog: undefined, events: [...s.world.events] } as RenderView, 0.5, 1 / 30)
    const seen = (views.mock.contexts.at(-1) as unknown as { views: Map<number, { flashing: boolean; sprite: Sprite }> }).views
    const marks = (glass.made as Graphics[]).filter((g) => !g.destroyed && fills(g).includes(0xd6e2ee) && fills(g).every((c) => [WHITE, 0xd6e2ee, 0x8ea3b8].includes(c)))
    return {
      sparks: sparks.mock.calls.filter(([key]) => key === 'hit').length,
      white: [brute, mutant].map((e) => !!seen.get(e.id)?.flashing),
      skid: marks.length ? marks.flatMap(fills).length : 0,
    }
  }
  for (let i = 0; i < 3; i++) tick()
  return { tick, brute, mutant, renderer }
}

describe('a rivet for each of them', () => {
  it('the mutant: a spark, and white as chalk. The brute: neither, and streaks for seven ticks', async () => {
    const { tick, brute, mutant } = await aboard()
    expect(tick(mutant)).toEqual({ sparks: 1, white: [false, true], skid: 0 })
    for (let i = 0; i < 6; i++) tick()
    const frames = [tick(brute), ...Array.from({ length: SKID.ticks + 2 }, () => tick())]
    expect(frames.map((f) => f.sparks)).toEqual(frames.map(() => 0))
    expect(frames.every((f) => !f.white[0] && !f.white[1])).toBe(true)
    expect(frames.map((f) => f.skid > 0)).toEqual(frames.map((_, i) => i < SKID.ticks))
  })

  it('a steady picture: the streaks, and not the flash', async () => {
    const first = async (steady: boolean): Promise<number> => {
      const { tick, brute } = await aboard(steady)
      return tick(brute).skid
    }
    const [a, b] = [await first(false), await first(true)]
    expect(b).toBeGreaterThan(3)
    expect(a - b).toBe(2)
  })
})
