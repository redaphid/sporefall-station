// @vitest-environment happy-dom
//
// The tag in the real renderer: one sign to a door, the camera's zoom undone,
// and no sign at all when there is nothing to say.

import { Container, Rectangle, Text, type Graphics } from 'pixi.js'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { RenderView } from '../app/session'
import { makeEntity, type Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnObject } from '../game/systems/objects'
import { runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { InputCmd } from '../game/types'
import { addEntity, type World } from '../game/world'
import { createUseSigns, type UseSign } from '../ui/useSigns'
import { CHAR_FOOT_OFFSET } from './anim'
import { createRenderer, type GameRenderer } from './renderer'
import { KEY_GAP, KEYS_APART, keyWidth, PAD_X, TAG_H, tagSize, textWidth, type Side } from './useTag'
import { UseSignsLayer, UseTagLayer } from './useTagLayer'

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
    ['a plain lock keeps its own fuller sign, and only that', (w) => door(w, { locked: true, lockLevel: 2 }), 'E', ['Pick lock · 3.5s']],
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
    expect(read({}, 'E', 'B')).toEqual(['E', 'B', 'Open'])
    expect(read({}, 'B')).toEqual(['B', 'Open'])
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

describe('a sign for everybody on the sofa', () => {
  type Box = { left: number; top: number; right: number; bottom: number }
  const SCREEN = { width: 740, height: 360 }
  const world = new Container()
  world.position.set(370 - 10 * 32, 180 - 6 * 32)
  const by = (slot: number, id: number, x: number, y: number, over: Partial<UseSign> = {}): UseSign => {
    const self = { x, y: y + 1.1 }
    return { id, x, y, text: 'Take 10 scrip', acts: true, alpha: 1, below: false, self, fallen: [], readers: [slot], keys: ['B'], stand: [self], ...over }
  }
  const meets = (a: Box, b: Box): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
  /** A body, from the hair to the boots. */
  const body = ({ x, y }: { x: number; y: number }): Box => {
    const [px, boots] = [370 + (x - 10) * 32, 180 + (y - 6 + CHAR_FOOT_OFFSET) * 32]
    return { left: px - 10, top: boots - 48, right: px + 10, bottom: boots }
  }
  const clear = (layer: UseSignsLayer, taken: Box[] = []): void => {
    const boxes = layer.shown.map((s) => s.box)
    const bodies = layer.shown.flatMap((s) => s.sign.stand.map(body))
    boxes.forEach((b, i) => {
      for (const other of [...boxes.slice(i + 1), ...taken, ...bodies]) expect(meets(b, other), `${i}: ${JSON.stringify(b)} on ${JSON.stringify(other)}`).toBe(false)
    })
  }

  it('four at four things in a row, a tile and a half apart: four signs, and none lies on another, on a body or on a plate', () => {
    const plates = [{ left: 0, top: 330, right: 740, bottom: 360 }, { left: 0, top: 0, right: 200, bottom: 100 }]
    for (const apart of [1.5, 2, 3, 5]) {
      const layer = new UseSignsLayer()
      const signs = [0, 1, 2, 3].map((i) => by(i, 10 + i, 10 + (i - 1.5) * apart, 6))
      layer.update(signs, world, SCREEN, () => plates)
      expect(layer.shown.map((s) => s.sign), `${apart} tiles apart`).toEqual(signs)
      clear(layer, plates)
      expect(wordsIn(layer.root)).toHaveLength(8)
    }
  })

  it('the first hangs as it would alone, whoever else has one', () => {
    const [alone, both] = [new UseSignsLayer(), new UseSignsLayer()]
    alone.update([by(0, 10, 10, 6)], world, SCREEN, () => [])
    both.update([by(0, 10, 10, 6), by(1, 11, 12, 6)], world, SCREEN, () => [])
    expect(both.shown[0].box).toEqual(alone.shown[0].box)
  })

  it('two things to say about one door: one sign on the other, and only the one by the door points at it', () => {
    const layer = new UseSignsLayer()
    const [no, yes] = [by(0, 10, 9.7, 6, { x: 10, text: 'Needs keycard', acts: false, keys: [] }), by(1, 10, 10.4, 6, { x: 10, text: 'Unlock' })]
    layer.update([no, yes], world, SCREEN, () => [])
    clear(layer)
    const [low, high] = layer.shown
    expect([low.side, high.side, low.box.top - high.box.bottom]).toEqual(['above', 'above', 2])
    expect((low.box.left + low.box.right) / 2).toBeCloseTo((high.box.left + high.box.right) / 2, 0)
    const plates = layer.root.children.map((tag) => tag.children[0].getLocalBounds())
    expect(plates[0].maxY, 'its tail').toBe(25)
    expect(plates[1].maxY, 'no tail').toBe(20)
  })

  it('stays where it hangs when the friend it shared the wall with goes, and theirs goes with them', () => {
    const layer = new UseSignsLayer()
    // A HUD that comes and goes puts the second one beside its thing.
    const chip = [{ left: 400, top: 120, right: 500, bottom: 160 }]
    const [mine, theirs] = [by(0, 10, 6, 6), by(1, 11, 12, 6)]
    layer.update([mine, theirs], world, SCREEN, () => chip)
    const { side, box } = layer.shown[1]
    expect(side).toBe('right')
    // What was in the way leaves a little room, not ample room: it does not hop back.
    const scrap = [{ left: 400, top: 100, right: 500, bottom: 124 }]
    layer.update([theirs], world, SCREEN, () => scrap)
    expect(layer.shown.map((s) => [s.sign.id, s.side, s.box])).toEqual([[11, side, box]])
    expect(wordsIn(layer.root)).toEqual(['B', 'Take 10 scrip'])
    layer.update([], world, SCREEN, () => scrap)
    expect([layer.shown, wordsIn(layer.root)]).toEqual([[], []])
    expect(layer.root.children).toHaveLength(2)
  })

  it('and so does player one’s when the friend’s goes: each sign keeps its own place in mind', () => {
    const layer = new UseSignsLayer()
    const chip = [{ left: 400, top: 120, right: 500, bottom: 160 }]
    const scrap = [{ left: 400, top: 100, right: 500, bottom: 124 }]
    const [mine, theirs] = [by(0, 11, 12, 6), by(1, 10, 6, 6)]
    layer.update([mine, theirs], world, SCREEN, () => chip)
    const { side, box } = layer.shown[0]
    expect(side).toBe('right')
    layer.update([mine], world, SCREEN, () => scrap)
    expect(layer.shown.map((s) => [s.sign.id, s.side, s.box])).toEqual([[11, side, box]])
  })

  it('one that had to go past something stays out there until there is ample room', () => {
    const layer = new UseSignsLayer()
    const sign = by(0, 10, 10, 6)
    const around = [{ left: 300, top: 133, right: 440, bottom: 153 }, { left: 280, top: 168, right: 352, bottom: 192 }, { left: 388, top: 168, right: 460, bottom: 192 }, { left: 300, top: 204, right: 440, bottom: 250 }]
    layer.update([sign], world, SCREEN, () => around)
    const [out] = layer.shown
    expect([out.side, out.box.bottom]).toEqual(['above', 133 - 6])
    // Room again by the thing, but only just.
    const tight = [{ left: 300, top: 160, right: 440, bottom: 166 }]
    layer.update([sign], world, SCREEN, () => tight)
    expect(layer.shown[0].box).toEqual(out.box)
    layer.update([sign], world, SCREEN, () => [])
    expect(layer.shown[0].box.bottom).toBe(153)
  })

  it('asks what else is on the glass once, however many there are, and never for nothing', () => {
    const layer = new UseSignsLayer()
    const taken = vi.fn(() => [])
    layer.update([], world, SCREEN, taken)
    expect(taken).not.toHaveBeenCalled()
    layer.update([by(0, 10, 6, 6), by(1, 11, 12, 6), by(2, 12, 15, 6)], world, SCREEN, taken)
    expect(taken).toHaveBeenCalledTimes(1)
  })

  it('one whose thing has left the glass makes no room for itself', () => {
    const layer = new UseSignsLayer()
    layer.update([by(0, 10, 99, 6), by(1, 11, 10, 6)], world, SCREEN, () => [])
    expect(layer.shown.map((s) => s.sign.id)).toEqual([11])
  })

  it('two keycaps stand side by side, and the words end where the sign does', () => {
    const layer = new UseTagLayer()
    const sign = by(1, 10, 10, 6, { keys: ['E', 'B'] })
    layer.update(sign, world, SCREEN, () => [])
    const [, e, b, text] = layer.root.children as [Graphics, Text, Text, Text]
    expect([e.text, b.text, text.text]).toEqual(['E', 'B', 'Take 10 scrip'])
    expect(b.position.x - e.position.x).toBe(keyWidth('B') + KEYS_APART)
    expect(text.position.x - b.position.x).toBe((keyWidth('B') + textWidth('B')) / 2 + KEY_GAP)
    expect(text.position.x + textWidth(sign.text) + PAD_X).toBe(tagSize(sign.text, sign.keys).w)
  })

  it('its edge is in the colour it is given, all of it, and changes with it', () => {
    const layer = new UseTagLayer()
    const edge = (over: Partial<UseSign>): { color: number; alpha: number } => {
      layer.update(by(1, 10, 10, 6, over), world, SCREEN, () => [])
      const { style } = (layer.root.children[0] as Graphics).context.instructions[1].data as { style: { color: number; alpha: number } }
      return { color: style.color, alpha: style.alpha }
    }
    expect(edge({ color: 0x97ffc0 })).toEqual({ color: 0x97ffc0, alpha: 1 })
    expect(edge({ color: 0x75cdff })).toEqual({ color: 0x75cdff, alpha: 1 })
    expect(edge({}).alpha).toBeCloseTo(0.6)
    expect(edge({ acts: false }).alpha).toBeCloseTo(0.3)
    expect(edge({ acts: false, color: 0x97ffc0 })).toEqual({ color: 0x97ffc0, alpha: 1 })
  })

  it('red print is for a pick that broke, and is gone with it', () => {
    const layer = new UseTagLayer()
    const print = (over: Partial<UseSign>): unknown => {
      layer.update(by(1, 10, 10, 6, over), world, SCREEN, () => [])
      return (layer.root.children.at(-1) as Text).style.fill
    }
    const [usual, dim] = [print({}), print({ acts: false })]
    expect([print({ ink: 0xff8a7a, acts: false }), print({ ink: 0xff8a7a }), print({})]).toEqual([0xff8a7a, 0xff8a7a, usual])
    expect(dim).not.toBe(usual)
  })
})

describe('player two in the real picture', () => {
  /** Two of them, each at something, drawn as main.ts draws them. */
  const evening = async (w: World, ticks: number, inputs = new Map<number, Partial<InputCmd>>()) => {
    const r = await createRenderer(document.createElement('div'), document.createElement('div'))
    const signs = createUseSigns()
    const keyOf = (slot: number): string => ['E', 'B'][slot]
    r.setLevel(w.level)
    for (let t = 0; t < ticks; t++) {
      runTicks(w, t === ticks - 5 ? inputs : new Map(), 1)
      const view = { ...viewOf(w), sofa: [1] }
      r.setUseSigns(signs.update(view, keyOf).signs, keyOf)
      r.draw(view, 0, 1 / 60)
    }
    return r.signsNow().map(({ sign }) => [sign.readers.map((s) => s + 1).join(), ...sign.keys, sign.text].join(' '))
  }
  const at = (w: World, tx: number, d: Partial<NonNullable<Entity['door']>> = {}): Entity => {
    const e = door(w, d)
    e.pos.x = e.prevPos.x = tx + 0.5
    return e
  }

  it('a lock and a door: a sign each, the lock’s once', async () => {
    const w = room((w) => (at(w, 12), at(w, 17, { locked: true, lockLevel: 2 })))
    spawnPlayer(w, 1, 17.5, 7.6)
    expect((await evening(w, 40)).sort()).toEqual(['1 E Open', '2 B Pick lock · 3.5s'])
  })

  it('they pick it, and player one’s door still says what it says', async () => {
    const w = room((w) => (at(w, 12), at(w, 17, { locked: true, lockLevel: 2 })))
    spawnPlayer(w, 1, 17.5, 7.6)
    expect((await evening(w, 40, new Map([[1, { interact: true }]]))).sort()).toEqual(['1 E Open', '2 Picking… stand still'])
  })
})

describe('the point of a sign', () => {
  const SCREEN = { width: 740, height: 360 }
  const world = new Container()
  world.position.set(370 - 10 * 32, 180 - 6 * 32)
  const MINT = 0x97ffc0
  /** Every px of the plate, by what was painted there last. */
  const pixels = (g: Graphics): Map<string, 'edge' | 'ink' | 'key'> => {
    const seen = new Map<string, 'edge' | 'ink' | 'key'>()
    for (const { data } of g.context.instructions) {
      const { path, style } = data as { path: { shapePath: { shapePrimitives: { shape: unknown }[] } }; style: { color: number } }
      for (const { shape } of path.shapePath.shapePrimitives) {
        if (!(shape instanceof Rectangle)) return expect.fail('a sign is made of whole px')
        for (let x = shape.x; x < shape.x + shape.width; x++) for (let y = shape.y; y < shape.y + shape.height; y++) seen.set(`${x},${y}`, style.color === MINT ? 'edge' : style.color < 0x202020 ? 'ink' : 'key')
      }
    }
    return seen
  }
  const hang = (side: Side, over: number) => {
    const layer = new UseTagLayer()
    const boxes: Record<Side, { left: number; top: number; right: number; bottom: number }[]> = {
      above: [],
      below: [{ left: 0, top: 0, right: 740, bottom: 170 }],
      left: [{ left: 0, top: 0, right: 740, bottom: 165 }, { left: 0, top: 195, right: 740, bottom: 360 }, { left: 380, top: 0, right: 740, bottom: 360 }],
      right: [{ left: 0, top: 0, right: 740, bottom: 165 }, { left: 0, top: 195, right: 740, bottom: 360 }],
    }
    world.position.x = 370 + over - 10 * 32
    const hung = layer.update({ id: 1, x: 10, y: 6, text: 'Take 10 scrip', acts: true, alpha: 1, below: false, self: { x: 10, y: 30 }, fallen: [], readers: [1], keys: ['B'], stand: [], color: MINT }, world, SCREEN, () => boxes[side])!
    expect(hung.side).toBe(side)
    return { layer, px: pixels(layer.root.children[0] as Graphics), at: 370 + over - layer.root.position.x }
  }

  it.each<[Side, number]>([['above', 0], ['above', -355], ['above', 350], ['below', 0], ['left', 0], ['right', 0]])('%s its thing (%i px off the middle): the coloured edge goes all the way round, point and all', (side, over) => {
    const { px } = hang(side, over)
    const bare = [...px].filter(([, what]) => what !== 'edge').filter(([at]) => {
      const [x, y] = at.split(',').map(Number)
      return [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].some(([nx, ny]) => !px.has(`${nx},${ny}`))
    })
    expect(bare).toEqual([])
  })

  it('and it is open where it meets the plate, and ends in a tip at the thing', () => {
    const { px, at } = hang('above', 0)
    expect(px.get(`${at},${TAG_H - 1}`)).toBe('ink')
    const tip = [...px.keys()].map((k) => k.split(',').map(Number)).filter(([, y]) => y === TAG_H + 4)
    expect(tip.map(([x]) => x).sort((a, b) => a - b)).toEqual([at - 1, at])
    expect(tip.every(([x, y]) => px.get(`${x},${y}`) === 'edge')).toBe(true)
  })
})
