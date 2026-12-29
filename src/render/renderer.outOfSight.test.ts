// @vitest-environment happy-dom
//
// Whoever is not in the picture is not drawn; and whoever is in it has been drawn in the
// very frame that shows them. The camera is put first, the people after it.
//
// The real GameRenderer over a fake pixi, on a deck 200 tiles long.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Container } from 'pixi.js'
import { HostSession } from '../app/hostSession'
import type { RenderView } from '../app/session'
import type { Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type SimEvent } from '../game/types'
import { TILE_PX } from './art'
import { EntityViews } from './sprites'

vi.mock('pixi.js', async (load) => (await import('./rendererTestkit')).fakePixi(await load<typeof import('pixi.js')>()))
vi.mock('./themeLoader', async () => (await import('./rendererTestkit')).fakeThemeLoader)

let createRenderer: typeof import('./renderer').createRenderer
beforeAll(async () => {
  history.replaceState(null, '', '?fx=off')
  ;({ createRenderer } = await import('./renderer'))
})
afterEach(() => vi.restoreAllMocks())

/** A body every fourth tile, all the way down the deck, and the player at one end. */
const deck = async () => {
  const s = new HostSession(7, { sample: emptyInput })
  s.world = worldFromRows(walledRoom(200, 40), { hostile: false })
  const me = (s.self = spawnPlayer(s.world, 0, 20, 20))
  const row = Array.from({ length: 48 }, (_, i) => spawnNpc(s.world, 'civilian', 4.5 + i * 4, 24))
  const drew = vi.spyOn(EntityViews.prototype, 'update')
  const renderer = await createRenderer(document.body)
  renderer.setLevel({ ...s.world.level, spawn: { x: 20, y: 20 } })
  const draw = (dt = 1 / 60, events: readonly SimEvent[] = []): void => {
    s.world.tick++
    renderer.draw({ ...s.renderView(), eventLog: undefined, events } as RenderView, 1, dt)
  }
  const spriteOf = (e: Entity): Container | undefined => (drew.mock.contexts.at(-1) as unknown as { views: Map<number, { sprite: Container }> }).views.get(e.id)?.sprite
  const put = (x: number): void => {
    for (const at of [me.pos, me.prevPos]) at.x = x
  }
  /** Who is drawn, by where they stand; and the tiles that the picture shows. */
  const shown = (): number[] => row.filter((e) => spriteOf(e)?.visible).map((e) => e.pos.x)
  const glass = (): [number, number] => {
    const rect = { x: 0, y: 0, w: 0, h: 0 }
    renderer.camera.viewRect(renderer.app.screen.width, renderer.app.screen.height, rect)
    return [rect.x / TILE_PX, (rect.x + rect.w) / TILE_PX]
  }
  return { s, me, row, renderer, draw, put, shown, glass }
}

describe('a deck far longer than the picture', () => {
  it('draws whoever is in it, and not the rest of the deck', async () => {
    const { draw, shown, glass, row } = await deck()
    for (let i = 0; i < 5; i++) draw()
    const [x0, x1] = glass()
    const due = row.map((e) => e.pos.x).filter((x) => x > x0 && x < x1)
    expect(due.length).toBeGreaterThan(3)
    expect(shown()).toEqual(expect.arrayContaining(due))
    expect(shown().length).toBeLessThan(due.length + 5)
  })

  it('and in the first frame of another place, those who are there', async () => {
    const { s, draw, shown, glass, put, renderer, row } = await deck()
    for (let i = 0; i < 5; i++) draw()
    for (const x of [150, 20, 90, 180]) {
      put(x)
      renderer.setLevel({ ...s.world.level, spawn: { x, y: 20 } }) // as a new floor would
      draw()
      const [x0, x1] = glass()
      expect(x0).toBeLessThan(x)
      expect(x1).toBeGreaterThan(x)
      expect(shown(), `at ${x}`).toEqual(expect.arrayContaining(row.map((e) => e.pos.x).filter((at) => at > x0 && at < x1)))
    }
  })
})
