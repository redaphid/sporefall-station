// @vitest-environment happy-dom
//
// Tap a thing and its card shows a picture of it. Below the second floor the
// station has its own hatches and its own generators, and for a while every card
// down there still carried a photograph from the surface: a wooden door, taped
// over a bulkhead.
//
// The real renderer draws real floors here with a labelled pack; the picture on
// the card must be the very texture that is standing in the room.

import { Texture } from 'pixi.js'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { HostSession } from '../app/hostSession'
import { populateWorld } from '../game/populate'
import { igniteCell } from '../game/systems/fire'
import { setupFloor } from '../game/systems/missions'
import { spawnSporeBurst } from '../game/systems/spore'
import { createWorld, type World } from '../game/world'
import { emptyInput } from '../game/types'
import { buildInfoCard } from '../ui/inspectModel'
import { EntityViews } from './sprites'

/** Every prop drawn as itself, and a camera that hands back the label of what it shot. */
const lab = vi.hoisted(() => ({ props: {} as Record<string, unknown>, flames: [] as unknown[] }))
vi.mock('pixi.js', async (load) => {
  const pixi = await load<typeof import('pixi.js')>()
  const fake = (await import('./rendererTestkit')).fakePixi(pixi)
  class Application extends fake.Application {
    constructor() {
      super()
      const shoot = (t: Texture) => ({ width: 1, height: 1, getContext: () => null, toDataURL: () => `picture of ${t.label}` })
      Object.assign(this.renderer, { extract: { canvas: shoot } })
    }
  }
  return { ...fake, Application }
})
vi.mock('./themeLoader', async () => ({
  ...(await import('./rendererTestkit')).fakeThemeLoader,
  loadSpriteTextures: async () => ({ props: lab.props, flames: lab.flames }),
}))

let createRenderer: typeof import('./renderer').createRenderer
beforeAll(async () => {
  history.replaceState(null, '', '?fx=off')
  const { PROP_NAMES } = await import('./theme')
  for (const name of PROP_NAMES) lab.props[name] = new Texture({ label: name })
  lab.flames.push(new Texture({ label: 'flame' }))
  ;({ createRenderer } = await import('./renderer'))
})
afterEach(() => vi.restoreAllMocks())

const floor = (seed: number, n: number): World => {
  const w = createWorld(seed, n, 'casual')
  populateWorld(w)
  setupFloor(w)
  return w
}

/** What each furnishing and door on the floor is drawn with, and what its card shows. */
const tour = async (worlds: World[]): Promise<{ plain: string; drawn: string; card: string | undefined }[]> => {
  const update = vi.spyOn(EntityViews.prototype, 'update')
  const renderer = await createRenderer(document.body)
  return worlds.flatMap((w) => {
    const session = new HostSession(1, { sample: emptyInput })
    session.world = w
    const view = { ...session.renderView(), self: undefined, entities: w.entities, level: w.level, floor: w.floor }
    renderer.setLevel(w.level)
    renderer.draw(view, 1, 1 / 60)
    const { views } = update.mock.contexts.at(-1) as unknown as { views: Map<number, { sprite: { texture: Texture } }> }
    return w.entities
      .filter((e) => (e.door || e.kind === 'interactable' || e.kind === 'fire') && views.has(e.id))
      .map((e) => {
        const plain = buildInfoCard(e).artKey
        return { plain, drawn: `picture of ${views.get(e.id)!.sprite.texture.label}`, card: renderer.entityThumb(plain) }
      })
  })
}

describe('the picture on a card is the thing in the room', () => {
  it('outside, down in the station, and back outside again', async () => {
    const seen = await tour([floor(7, 1), floor(7, 3), floor(2, 3), floor(5, 5), floor(7, 1)])
    for (const { plain, drawn, card } of seen) expect(card, plain).toBe(drawn)
    const pictures = (plain: string): Set<string | undefined> => new Set(seen.filter((s) => s.plain === plain).map((s) => s.card))
    // The tour is only worth the walk if it passed the things that change.
    expect(pictures('door')).toContain('picture of bulkhead-door')
    expect(pictures('door').size).toBe(2)
    expect(pictures('door.locked')).toContain('picture of bulkhead-door-locked')
    expect(pictures('generator')).toEqual(new Set(['picture of generator']))
    expect(pictures('barrel')).toEqual(new Set(['picture of barrel', 'picture of coolant-tank']))
  })
  it('a fire and a cloud of spores, which are not furniture but do hang about', async () => {
    const w = floor(7, 1)
    const { x, y } = w.level.spawn
    igniteCell(w, x, y)
    spawnSporeBurst(w, x, y)
    const seen = (await tour([w])).filter((s) => ['fire', 'spore'].includes(s.plain))
    expect(new Set(seen.map((s) => s.plain))).toEqual(new Set(['fire', 'spore']))
    for (const { plain, drawn, card } of seen) expect([plain, drawn, card]).toEqual([plain, 'picture of flame', 'picture of flame'])
  })
})
