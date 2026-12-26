// @vitest-environment happy-dom
//
// The pilot light: the first frame of the world draws one square of added black,
// so the driver has built "added light" before the first spark needs it. How long
// the first blast holds the screen is measured in a real browser (the numbers are
// in the PR); what is pinned here is that the square is there for exactly the
// first frame, that nobody can see it, and that the real renderer carries it.

import { Container, type ColorMatrixFilter, type Sprite } from 'pixi.js'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { coopRig, FRAME } from '../app/earshotTestkit'
import { defaultSettings, saveSettings } from '../app/settings'
import { walledRoom, worldFromRows } from '../game/testkit'
import { PilotLight } from './pilotLight'

vi.mock('pixi.js', async (load) => (await import('./rendererTestkit')).fakePixi(await load()))
vi.mock('./themeLoader', async () => (await import('./rendererTestkit')).fakeThemeLoader)

let createRenderer: typeof import('./renderer').createRenderer
beforeAll(async () => {
  history.replaceState(null, '', '?fx=off')
  ;({ createRenderer } = await import('./renderer'))
})
afterEach(() => localStorage.clear())

const all = (root: Container): Container[] => [root, ...root.children.flatMap((c) => all(c as Container))]
/** Everything on the stage a driver would be asked to draw as added light. */
const added = (root: Container): Sprite[] =>
  all(root).filter((c) => (c as Sprite).texture && c.blendMode === 'add' && c.alpha > 0 && c.visible) as Sprite[]

describe('the square of black', () => {
  it('is added light, opaque and black: drawn by the driver, seen by nobody', () => {
    const world = new Container()
    const pilot = new PilotLight(world)
    pilot.update()
    const [flame, ...rest] = world.children as Sprite[]
    expect(rest).toEqual([])
    expect([flame.blendMode, flame.tint, flame.alpha, flame.visible, flame.renderable]).toEqual(['add', 0x000000, 1, true, true])
    expect(flame.width * flame.height).toBeGreaterThan(0)
    expect(pilot.lit).toBe(true)
  })

  it('burns for one frame and never again', () => {
    const world = new Container()
    const pilot = new PilotLight(world)
    const seen = Array.from({ length: 5 }, () => (pilot.update(), [world.children.length, pilot.lit]))
    expect(seen).toEqual([[1, true], [0, false], [0, false], [0, false], [0, false]])
  })

  it('leaves its neighbours alone', () => {
    const world = new Container()
    const before = world.addChild(new Container())
    const pilot = new PilotLight(world)
    const after = world.addChild(new Container())
    pilot.update()
    pilot.update()
    expect(world.children).toEqual([before, after])
  })
})

describe('in the real renderer', () => {
  /** An empty room, a few frames of it: what each frame adds, and whether it is graded. */
  const frames = async (quality: 'off' | 'low' | 'high', n = 4) => {
    saveSettings({ ...defaultSettings(), effectsQuality: quality })
    const rig = await coopRig({ makeWorld: () => worldFromRows(walledRoom(12, 9)) })
    const { app, ...renderer } = await createRenderer(document.body)
    const seen: { black: number; filters: ColorMatrixFilter[] }[] = []
    rig.host.readers.push((view) => {
      if (seen.length === 0) renderer.setLevel(view.level)
      renderer.draw(view, 0, FRAME)
      const filters = all(app.stage).flatMap((c) => (c.filters ?? []) as ColorMatrixFilter[])
      seen.push({ black: added(app.stage).filter((s) => s.tint === 0).length, filters })
    })
    for (let i = 0; i < n; i++) rig.host.frame(FRAME)
    return seen
  }

  it.each(['off', 'low', 'high'] as const)('with effects %s, the first frame carries it and no other does', async (quality) => {
    expect((await frames(quality)).map((f) => f.black)).toEqual([1, 0, 0, 0])
  })

  it('the first frame also builds the grade a blast is seen through, and it changes no colour', async () => {
    const [first, ...rest] = await frames('high')
    expect(first.filters).toHaveLength(1)
    expect([...first.filters[0].matrix]).toEqual([1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0])
    expect(rest.map((f) => f.filters)).toEqual([[], [], []])
  })

  it('and only for a player whose blasts are graded', async () => {
    expect((await frames('low')).map((f) => f.filters)).toEqual([[], [], [], []])
    expect((await frames('off')).map((f) => f.filters)).toEqual([[], [], [], []])
  })
})
