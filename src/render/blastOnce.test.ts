// @vitest-environment happy-dom
//
// It goes off once. Every blast there is, in the real renderer, on a phone that has
// only just loaded and is still baking its pictures, from the tick it goes off to
// well after it is over: once its light has begun to fall it never rises again.

import type { Container, Sprite } from 'pixi.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { coopRig, FRAME } from '../app/earshotTestkit'
import { defaultSettings, saveSettings } from '../app/settings'
import { MODS } from '../game/data/mods'
import { walledRoom, worldFromRows } from '../game/testkit'
import type { SimEvent } from '../game/types'
import { blastTint } from './bulletVisuals'

vi.mock('pixi.js', async (load) => (await import('./rendererTestkit')).fakePixi(await load()))
vi.mock('./themeLoader', async () => (await import('./rendererTestkit')).fakeThemeLoader)

type Boom = Extract<SimEvent, { type: 'explosion' }>
const RADII = [1.1, 1.6, 1.7, 1.8, 2, 2.2, 2.4]
/** Plain, and every element a blast can carry: a new one is played here too. */
const COLOURS = [undefined, ...Object.keys(MODS).filter((id) => blastTint(id) !== undefined)]

/** A phone that bakes one picture to a drawn frame, however little is asked of it. */
beforeEach(() => {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => (now += 5))
  vi.resetModules()
  history.replaceState(null, '', '?fx=off')
  saveSettings({ ...defaultSettings(), effectsQuality: 'off' })
})
afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

const all = (root: Container): Container[] => [root, ...root.children.flatMap((c) => all(c as Container))]
/** How much light a blast's sprite throws: what its pixels add up to, at the size
 * and tint it is drawn. */
const kept = new Map<unknown, number>()
const lightOf = (s: Sprite): number => {
  const rgba = s.texture.source.resource as Uint8Array
  if (!kept.has(rgba)) {
    let sum = 0
    for (let i = 0; i < rgba.length; i += 4) sum += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]
    kept.set(rgba, sum)
  }
  return kept.get(rgba)! * s.scale.x ** 2 * (((s.tint >> 8) & 255) / 255)
}

/** The light on both phones, a drawn frame at a time, when `booms` go off `after`
 * frames in. */
const filmed = async (booms: Boom[], after: number, frames: number) => {
  const { createRenderer } = await import('./renderer')
  const rig = await coopRig({ makeWorld: () => worldFromRows(walledRoom(14, 11)) })
  const eye = async (d: typeof rig.host) => {
    const { app, ...renderer } = await createRenderer(document.body)
    let level: unknown
    const light: number[] = []
    d.readers.push((view) => {
      if (level !== view.level) renderer.setLevel((level = view.level))
      renderer.draw(view, 0, FRAME)
      const lit = all(app.stage).filter((c) => 'texture' in c && (c as Sprite).texture.label === 'blast') as Sprite[]
      light.push(lit.reduce((sum, s) => sum + lightOf(s), 0))
    })
    return light
  }
  const [host, guest] = [await eye(rig.host), await eye(rig.guest)]
  await rig.play({ frames, before: (i) => i === after && booms.forEach((b) => rig.ring(b)) })
  return { host, guest }
}

/** The first frame at which it grows brighter after it has begun to fade. */
const relit = (light: number[]): number => {
  let falling = false
  for (let i = 1; i < light.length; i++) {
    if (falling && light[i] > light[i - 1] * 1.001) return i
    if (light[i] < light[i - 1]) falling = true
  }
  return -1
}

describe.each(COLOURS)('a blast that carries %s', (element) => {
  it.each(RADII)('of %f tiles goes off once', async (radius) => {
    const { host, guest } = await filmed([{ type: 'explosion', x: 6.5, y: 5.5, radius, ...(element ? { element } : {}) }], 3, 60)
    for (const light of [host, guest]) {
      expect(Math.max(...light)).toBeGreaterThan(0)
      expect(relit(light), light.map((l) => Math.round(l / 1000)).join(' ')).toBe(-1)
      expect(light.slice(-10)).toEqual(new Array(10).fill(0)) // over, and still over
    }
  })
})

it('and so does a second one of another size, while the first is still going', async () => {
  const booms = [1.1, 2.4].map((radius, i): Boom => ({ type: 'explosion', x: 4.5 + i * 4, y: 5.5, radius }))
  const { host, guest } = await filmed(booms, 3, 60)
  expect([relit(host), relit(guest)]).toEqual([-1, -1])
})

it('there are colours to play', () => expect(COLOURS).toEqual(expect.arrayContaining([undefined, 'frost', 'incendiary', 'shock'])))

it('the check itself knows a second flash when it sees one', () => {
  expect(relit([0, 0, 9, 9, 5, 3, 0, 0])).toBe(-1)
  expect(relit([0, 0, 9, 5, 3, 9, 0])).toBe(5)
  expect(relit([0, 9, 0, 0, 0, 2, 0])).toBe(5)
})
