// @vitest-environment happy-dom
//
// Ten thousand boards on the deck, and nobody aboard has moved one of them. It is the
// camera that walks. An old phone should not have to be told of every board where it
// lies now, sixty times a second, for a player who took one step.
//
// The real GameRenderer over a fake pixi. What a phone would then have to work out is
// counted in pixi's own books: which things it places anew, and which lists it rewrites.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Container, updateRenderGroupTransforms, type RenderGroup, type Sprite } from 'pixi.js'
import { HostSession } from '../app/hostSession'
import type { RenderView } from '../app/session'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { spawnObject } from '../game/systems/objects'
import { walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput } from '../game/types'
import { TILE_PX } from './art'
import { TilemapView } from './tilemap'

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
  history.replaceState(null, '', '?fx=off')
  ;({ createRenderer } = await import('./renderer'))
})
afterEach(() => vi.restoreAllMocks())

/** The driver's side, which has nothing to say here. */
const pipes = new Proxy({}, { get: () => ({ updateRenderable: () => {} }) }) as RenderGroup['instructionSet']['renderPipes']

const everything = (c: Container): Container[] => [c, ...c.children.flatMap(everything)]
/** What stands in one group's list: all of it that is to be seen, and a group within it as one. */
const listed = (c: Container): number => c.children.reduce((n, k) => (k.visible ? n + 1 + (k.renderGroup ? 0 : listed(k)) : n), 0)

const deck = async (w = 100, h = 60) => {
  const built = vi.spyOn(TilemapView.prototype, 'build')
  const s = new HostSession(7, { sample: emptyInput })
  s.world = worldFromRows(walledRoom(w, h), { hostile: false })
  const me = (s.self = spawnPlayer(s.world, 0, w / 2, h / 2))
  const renderer = await createRenderer(document.body)
  renderer.setLevel(s.world.level)
  const floor = (built.mock.contexts.at(-1) as TilemapView).root
  const stage = glass.stage as Container
  const draw = (at?: { x: number; y: number }): void => {
    if (at) for (const o of [me.pos, me.prevPos]) Object.assign(o, at)
    if (at) renderer.camera.snapTo(at.x, at.y)
    s.world.tick++
    renderer.draw(s.renderView() as RenderView, 0.5, 1 / 60)
  }
  /** What pixi does before it draws: every group's books, and then they are up to date. */
  const reckon = (): { placed: number; rewritten: number } => {
    stage.enableRenderGroup()
    const place = vi.spyOn(Container.prototype, 'updateLocalTransform')
    updateRenderGroupTransforms(stage.renderGroup, true)
    const placed = place.mock.calls.length
    place.mockRestore()
    const groups = everything(stage).flatMap((c) => (c.renderGroup ? [c.renderGroup] : []))
    const rewritten = groups.filter((g) => g.structureDidChange).reduce((n, g) => n + listed(g.root), 0)
    for (const g of groups) {
      g.structureDidChange = false
      g.instructionSet.renderPipes = pipes
    }
    return { placed, rewritten }
  }
  draw({ x: w / 2, y: h / 2 })
  reckon()
  draw()
  reckon()
  return { s, me, renderer, floor, stage, draw, reckon }
}

describe('a floor that lies still', () => {
  it('is not placed anew when the camera walks, board by board', async () => {
    const { floor, draw, reckon } = await deck()
    expect(everything(floor).length).toBeGreaterThan(6000)
    draw({ x: 50.2, y: 30.1 })
    expect(reckon().placed).toBeLessThan(60)
  })

  it('nor when it runs, for a hundred pictures, but for what comes into sight', async () => {
    const { floor, draw, reckon } = await deck()
    let placed = 0
    for (let i = 0; i < 100; i++) {
      draw({ x: 30 + i * 0.3, y: 30 + Math.sin(i / 9) * 8 })
      placed += reckon().placed
    }
    expect(placed / 100).toBeLessThan(everything(floor).length / 50)
  })

  it('nor is all that stands about on it', async () => {
    const { s, draw, reckon } = await deck()
    for (let i = 0; i < 300; i++) spawnObject(s.world, 'crate', 2 + (i % 48) * 2, 3 + Math.floor(i / 48) * 8)
    draw()
    expect(reckon().placed).toBeGreaterThanOrEqual(300) // the first time, each of them
    draw({ x: 50.2, y: 30.1 })
    expect(reckon().placed).toBeLessThan(60)
  })

  it('and is not listed anew because somebody walks in, or falls', async () => {
    const { s, draw, reckon } = await deck()
    const one = spawnNpc(s.world, 'brute', 52, 30)
    draw()
    const came = reckon().rewritten
    expect(came).toBeGreaterThan(0) // somebody has to be told
    expect(came).toBeLessThan(60)
    one.dead = true
    s.world.entities = s.world.entities.filter((e) => e !== one)
    draw()
    expect(reckon().rewritten).toBeLessThan(60)
  })

  it('but it is when the camera comes to boards that were out of sight', async () => {
    const { draw, reckon } = await deck()
    draw({ x: 20, y: 15 })
    expect(reckon().rewritten).toBeGreaterThan(400)
  })
})

describe('and what stands on it', () => {
  it('is where the camera says, board and body', async () => {
    const { s, renderer, floor, stage, draw, reckon } = await deck()
    const crate = spawnNpc(s.world, 'brute', 47, 33)
    renderer.camera.snapZoom(1.37)
    for (const at of [{ x: 50.31, y: 29.77 }, { x: 44.4, y: 35.2 }]) {
      draw(at)
      reckon()
      const board = floor.children[0]
      const corner = renderer.worldToScreen(board.position.x / TILE_PX, board.position.y / TILE_PX)
      expect(board.worldTransform.tx).toBeCloseTo(corner.x, 6)
      expect(board.worldTransform.ty).toBeCloseTo(corner.y, 6)
      expect(board.worldTransform.a).toBeCloseTo(1.37, 6)
      const feet = renderer.worldToScreen(crate.pos.x, crate.pos.y)
      const boards = new Set(everything(floor))
      const near = everything(stage).filter((c) => 'texture' in c && !boards.has(c) && Math.abs(c.worldTransform.tx - feet.x) < 3 && Math.abs(c.worldTransform.ty - feet.y) < TILE_PX * 1.37)
      expect(near.length).toBeGreaterThan(0)
    }
  })

  it('and the floor has the colour of its deck, the bodies upon it have not', async () => {
    const { s, renderer, floor, draw, reckon } = await deck()
    for (const biome of ['flooded', 'overgrown'] as const) {
      renderer.setLevel({ ...s.world.level, complex: { ...s.world.level.complex, biome } } as unknown as typeof s.world.level)
      draw()
      reckon()
      const tint = floor.tint
      expect(tint).not.toBe(0xffffff)
      const bgr = ((tint & 255) << 16) | (tint & 0xff00) | (tint >> 16)
      expect(floor.renderGroup.worldColor).toBe(bgr)
      expect((floor.children[0].children[0] as Sprite).groupColor).toBe(0xffffff) // not twice
      expect(floor.parent!.renderGroup.worldColor).toBe(0xffffff)
    }
  })
})
