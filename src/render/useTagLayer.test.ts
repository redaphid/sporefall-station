// @vitest-environment happy-dom
//
// The tag in the real renderer: one sign to a door, the camera's zoom undone,
// and no sign at all when there is nothing to say.

import { Container, Text } from 'pixi.js'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnObject } from '../game/systems/objects'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { addEntity, type World } from '../game/world'
import { createUseSigns } from '../ui/useSigns'
import { CHAR_FOOT_OFFSET } from './anim'
import { createRenderer, type GameRenderer } from './renderer'
import { tagSize } from './useTag'
import { UseTagLayer } from './useTagLayer'

vi.mock('pixi.js', async (load) => (await import('./rendererTestkit')).fakePixi(await load()))
vi.mock('./themeLoader', async () => (await import('./rendererTestkit')).fakeThemeLoader)

beforeAll(() => {
  // Nothing here listens.
  vi.stubGlobal('AudioContext', undefined)
})

const wordsIn = (node: Container): string[] => {
  if (!node.visible) return []
  return [...(node instanceof Text && node.text ? [node.text] : []), ...node.children.flatMap((c) => wordsIn(c as Container))]
}

const room = (furnish: (w: World) => unknown): World => {
  const w = worldFromRows(walledRoom(24, 14), { floor: 3, hostile: false })
  furnish(w)
  spawnPlayer(w, 0, 12.5, 7.6)
  return w
}
const door = (w: World, d: Partial<NonNullable<Entity['door']>> = {}): Entity => {
  const e = makeEntity('door', 'door', 12.5, 6.5, 0.5)
  e.door = { open: false, locked: false, lockLevel: 0, ...d }
  e.interact = { verb: 'open', range: 1.3 }
  return addEntity(w, e)
}
const viewOf = (w: World): RenderView => ({
  entities: w.entities,
  events: w.events,
  tick: w.tick,
  runEpoch: 1,
  level: w.level,
  floor: w.floor,
  missionText: '',
  missionComplete: false,
  gameOver: false,
  self: w.entities.find((e) => e.playerCtl),
})

/** Play `ticks` as main.ts does, and read back every word in the pick layer. */
const play = async (w: World, ticks: number, key: string | undefined, during: (r: GameRenderer, t: number) => void = () => {}) => {
  const ui = document.createElement('div')
  const r = await createRenderer(document.createElement('div'), ui)
  const signs = createUseSigns()
  r.setLevel(w.level)
  let shown: string[] = []
  for (let t = 0; t < ticks; t++) {
    runTicks(w, new Map(), 1)
    during(r, t)
    const view = viewOf(w)
    r.setUseSigns(signs.update(view, () => key).signs)
    r.draw(view, 0, 1 / 60)
    shown = wordsIn(r.app.stage).filter((s) => s !== 'P1')
  }
  return shown
}

describe('one sign to a door', () => {
  it.each<[string, (w: World) => unknown, string | undefined, string[]]>([
    ['a shut door shows its key and its verb', (w) => door(w), 'E', ['E', 'Open']],
    ['on a phone, the verb alone', (w) => door(w), undefined, ['Open']],
    ['a refusal shows no key: there is nothing to press', (w) => (spawnObject(w, 'vending', 12, 6).used = true), 'E', ['Empty']],
    ['a plain lock keeps its own fuller sign, and only that', (w) => door(w, { locked: true, lockLevel: 2 }), 'E', ['Lock II · Use to pick (3.5s)']],
    ['a sealed hatch says what it wants', (w) => door(w, { locked: true, lockLevel: 2, sealKind: 'keycard', keyId: 'keycard:wing1' }), 'E', ['Needs keycard']],
    ['an empty room says nothing', () => {}, 'E', []],
  ])('%s', async (_name, furnish, key, words) => {
    expect(await play(room(furnish), 40, key)).toEqual(words)
  })
})

describe('the layer', () => {
  const TAG = { id: 7, x: 10, y: 6, text: 'Open', acts: true, alpha: 1, below: false, self: { x: 10, y: 7.1 }, fallen: [] as { x: number; y: number }[], readers: [0], keys: ['E'], stand: [{ x: 10, y: 7.1 }] }
  const SCREEN = { width: 740, height: 360 }
  const at = (zoom: number) => {
    const world = new Container()
    world.scale.set(zoom)
    world.position.set(370 - 10 * 32 * zoom, 180 - 6 * 32 * zoom)
    return world
  }

  it.each([[0.5, 1], [1, 1], [1.5, 1.5], [4, 1.5]])('at zoom %d the print is %d times life size', (zoom, scale) => {
    const layer = new UseTagLayer()
    const world = at(zoom)
    layer.update(TAG, world, SCREEN, () => [])
    expect(layer.root.visible).toBe(true)
    expect(layer.root.scale.x).toBeCloseTo(scale)
    const corner = layer.root.position
    expect([corner.x, corner.y]).toEqual([Math.round(corner.x), Math.round(corner.y)])
    expect(corner.y).toBeLessThan(180)
  })

  it('steps round the HUD the page really has, and asks for it only with something to place', () => {
    const layer = new UseTagLayer()
    const world = at(1)
    const taken = vi.fn(() => [{ left: 300, top: 100, right: 440, bottom: 160 }])
    layer.update(undefined, world, SCREEN, taken)
    expect(taken).not.toHaveBeenCalled()
    layer.update(TAG, world, SCREEN, taken)
    // Overhead is taken and the player stands below: that leaves the side.
    expect(layer.root.position.x).toBeGreaterThan(370 + 16)
    layer.update({ ...TAG, x: 99 }, world, SCREEN, taken)
    expect(layer.root.visible).toBe(false)
  })

  it('never hangs over a friend who is down just past the door', () => {
    const layer = new UseTagLayer()
    for (const zoom of [1, 1.5, 2]) {
      layer.update({ ...TAG, fallen: [{ x: 10, y: 4.9 }] }, at(zoom), SCREEN, () => [])
      expect(layer.root.visible).toBe(true)
      expect(layer.root.position.x, `zoom ${zoom}`).toBeGreaterThan(370 + 16 * zoom)
    }
  })

  it('swaps words, keys and refusals without leaving old print behind', () => {
    const layer = new UseTagLayer()
    const world = at(1)
    const read = (tag: Partial<typeof TAG>, ...keys: string[]): string[] => (layer.update({ ...TAG, keys, ...tag }, world, SCREEN, () => []), wordsIn(layer.root))
    expect(read({}, 'E')).toEqual(['E', 'Open'])
    expect(read({}, 'B')).toEqual(['B', 'Open'])
    expect(read({ text: 'Blocked', acts: false })).toEqual(['Blocked'])
    expect(read({ text: 'Close' })).toEqual(['Close'])
  })

  it('keeps off the player, from wherever they stand and however close the camera', () => {
    for (const zoom of [0.75, 1, 1.5, 2, 3]) {
      for (let a = 0; a < 48; a++) {
        const [dx, dy] = [Math.cos((a / 24) * Math.PI) * 1.05, Math.sin((a / 24) * Math.PI) * 1.05]
        const layer = new UseTagLayer()
        const world = at(zoom)
        const text = 'Take 10 scrip'
        layer.update({ ...TAG, text, below: dy < 0.4, stand: [{ x: 10 + dx, y: 6 + dy }] }, world, SCREEN, () => [])
        const [x, y, s] = [layer.root.position.x, layer.root.position.y, layer.root.scale.x]
        const { w, h } = tagSize(text, ['E'])
        const T = 32 * zoom
        const [px, boots] = [370 + dx * T, 180 + (dy + CHAR_FOOT_OFFSET) * T]
        const over = x < px + 0.3 * T && x + w * s > px - 0.3 * T && y < boots && y + h * s > boots - 1.5 * T
        expect(over, `zoom ${zoom}, player ${dx.toFixed(2)},${dy.toFixed(2)} from the thing, tag at ${x},${y}`).toBe(false)
      }
    }
  })
})
