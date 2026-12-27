// @vitest-environment happy-dom
//
// Saturday. The box with the second controller is open before the box with the cake.
// Everybody has read the words on it. Nobody has read the ones underneath: "who is who?"

import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Graphics } from 'pixi.js'
import { HostSession } from '../app/hostSession'
import { makeEntity, type Entity } from '../game/entity'
import { emptyInput } from '../game/types'
import { charFootPx } from './anim'
import { TILE_PX } from './art'
import { DOWNED_COLOR_INT, playerColorInt } from './playerIdentity'
import { PlayerMarkerLayer } from './playerMarkerLayer'

vi.mock('pixi.js', async (load) => (await import('./rendererTestkit')).fakePixi(await load()))
vi.mock('./themeLoader', async () => (await import('./rendererTestkit')).fakeThemeLoader)

let createRenderer: typeof import('./renderer').createRenderer
beforeAll(async () => {
  ;({ createRenderer } = await import('./renderer'))
}, 60_000)

const WHITE = 0xffffff
const player = (slot: number, over: Partial<Entity> = {}): Entity => {
  const e = makeEntity('player', 'player', 10 + slot * 2, 10)
  e.id = 100 + slot
  e.playerCtl = { playerId: slot } as Entity['playerCtl']
  return Object.assign(e, over)
}
const crew = (n: number): Entity[] => Array.from({ length: n }, (_, slot) => player(slot))
/** One frame: the colour of each ring in the order it is painted, and how many pieces it is in: 0 is a whole one. */
const look = (entities: Entity[], sofa?: readonly number[], self: number | undefined = 100, layer = new PlayerMarkerLayer()): [number, number][] => {
  layer.update(entities, self, 1, 5, sofa)
  const g = (layer as unknown as { g: Graphics }).g
  return g.context.instructions.flatMap((i): [number, number][] => {
    const { style, path } = i.data as { style: { color: number }; path: { instructions: { action: string }[] } }
    const did = path.instructions.map((p) => p.action)
    return style.color === 0 ? [] : [[style.color, did.includes('ellipse') ? 0 : did.filter((d) => d === 'moveTo').length]]
  })
}

describe('who is who on one screen', () => {
  it('alone: a white ring, whole, whatever a list of nobody says', () => {
    expect(look(crew(1))).toEqual([[WHITE, 0]])
    expect(look(crew(1), [])).toEqual([[WHITE, 0]])
  })

  it('four on one TV: a colour each, and as many pieces as their number', () => {
    expect(look(crew(4), [1, 2, 3])).toEqual([0, 1, 2, 3].map((slot) => [playerColorInt(slot), slot + 1]))
  })

  it('turns with the frame the second controller joins in, and back with the frame it leaves in', () => {
    const layer = new PlayerMarkerLayer()
    const frames = [[], [], [1], [1], [1], [], []].map((sofa) => look(crew(2), sofa, 100, layer))
    const [alone, both] = [frames[0], frames[2]]
    expect(alone).toEqual([[playerColorInt(1), 0], [WHITE, 0]])
    expect(both).toEqual([[playerColorInt(0), 1], [playerColorInt(1), 2]])
    expect(frames).toEqual([alone, alone, both, both, both, alone, alone])
  })

  it('a friend with a phone of their own keeps the quiet ring', () => {
    expect(look(crew(3), [2])).toEqual([[playerColorInt(1), 0], [playerColorInt(0), 1], [playerColorInt(2), 3]])
  })

  it('player one is gone for good: player two is still player two, and not "you"', () => {
    expect(look([player(0, { dead: true }), player(1)], [1])).toEqual([[playerColorInt(1), 2]])
    expect(look([player(1)], [1], undefined)).toEqual([[playerColorInt(1), 2]])
  })

  it('somebody down is red with the X, last and on top, on a sofa as anywhere', () => {
    const [p1, p2] = crew(2)
    p1.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 } as NonNullable<Entity['playerCtl']>['downed']
    expect(look([p1, p2], [1])).toEqual([[playerColorInt(1), 2], [DOWNED_COLOR_INT, 0], [DOWNED_COLOR_INT, 2]])
  })

  it('a controller for somebody who has no body yet', () => {
    expect(look(crew(1), [1])).toEqual([[playerColorInt(0), 1]])
  })

  it('it lies at their feet, and its shadow goes round every end and still leaves the gaps open', () => {
    const [p1, p2] = crew(2)
    p2.prevPos = { x: 11, y: 10 } // a step behind: half way there on this frame
    const layer = new PlayerMarkerLayer()
    layer.update([p1, p2], 100, 0.5, 5, [1])
    const drawn = (layer as unknown as { g: Graphics }).g.context.instructions.map((i) => {
      const { style, path } = i.data as { style: { color: number }; path: { instructions: { action: string; data: number[] }[] } }
      const pieces: [number, number][][] = []
      for (const { action, data } of path.instructions) (action === 'moveTo' ? pieces[pieces.push([]) - 1] : pieces.at(-1)!).push([data[0], data[1]])
      return { color: style.color, pieces: pieces.filter((p) => p.length > 1) }
    })
    const feet = [(11 + (12 - 11) / 2) * TILE_PX, charFootPx(10, TILE_PX)]
    const [, , shadow, ring] = drawn
    expect([shadow.color, ring.color]).toEqual([0, playerColorInt(1)])
    const open = ({ pieces }: (typeof drawn)[number]): number[] => pieces.map((p, k) => {
      const [x, y] = p.at(-1)!
      const [nx, ny] = pieces[(k + 1) % pieces.length][0]
      return Math.hypot(nx - x, ny - y)
    })
    for (const { pieces } of [shadow, ring]) {
      const all = pieces.flat()
      expect(pieces).toHaveLength(2)
      expect((Math.min(...all.map(([x]) => x)) + Math.max(...all.map(([x]) => x))) / 2).toBeCloseTo(feet[0], 5)
      expect((Math.min(...all.map(([, y]) => y)) + Math.max(...all.map(([, y]) => y))) / 2).toBeCloseTo(feet[1], 5)
    }
    open(ring).forEach((wide, k) => {
      const dark = open(shadow)[k]
      expect(wide - dark).toBeCloseTo(2, 1) // a pixel past each end
      expect(dark).toBeGreaterThan(1.5) // and the floor shows between them
    })
  })

  it('the picture asks the run who sits here, every frame', async () => {
    const drawn = vi.spyOn(PlayerMarkerLayer.prototype, 'update')
    const renderer = await createRenderer(document.body)
    const view = new HostSession(7, { sample: emptyInput }).renderView()
    renderer.setLevel(view.level)
    for (const sofa of [undefined, [1], [1, 2], undefined]) renderer.draw({ ...view, ...(sofa && { sofa }) }, 0, 1 / 60)
    expect(drawn.mock.calls.map((c) => c[4])).toEqual([undefined, [1], [1, 2], undefined])
  })
})
