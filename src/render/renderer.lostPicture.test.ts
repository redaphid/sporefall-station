// @vitest-environment happy-dom
//
// The drawings were gone and the station was not. Somebody had to go round with a lamp and
// a pencil, and look behind every door for one that still hung there from before.
//
// The real GameRenderer over a fake pixi in which every picture drawn (generateTexture)
// remembers on which chip. The phone takes that chip and gives another, and from then on
// nothing on the glass may be from the one before.

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Container, Sprite, Texture } from 'pixi.js'
import { HostSession } from '../app/hostSession'
import type { RenderView } from '../app/session'
import { spawnNpc } from '../game/populate'
import { spawnProjectile } from '../game/systems/combat'
import { spawnPlayer } from '../game/player'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import { emptyInput, type SimEvent } from '../game/types'
import { WhiteFrames } from './whiteFrames'

interface Bench {
  stage?: unknown
  canvas?: HTMLCanvasElement
  lost: boolean
  chip: number
  drawnOn: WeakMap<object, number>
  onDraw?: () => void
  thumbs: number
  /** What a thumbnail was last taken of. */
  sat?: unknown
  /** The stands the sketches stood on (easel.ts). */
  stands: Set<unknown>
}
const bench = vi.hoisted((): Bench => ({ lost: false, chip: 1, drawnOn: new WeakMap(), thumbs: 0, stands: new Set() }))
vi.mock('pixi.js', async (load) => {
  const real = await load<typeof import('pixi.js')>()
  const pixi = (await import('./rendererTestkit')).fakePixi(real)
  class Application extends pixi.Application {
    constructor() {
      super()
      bench.stage = this.stage
      bench.canvas = this.canvas
      Object.assign(this.renderer, {
        gl: { isContextLost: () => bench.lost },
        generateTexture: (what: Container | { target: Container }) => {
          bench.onDraw?.()
          const sketch = what instanceof real.Container ? what : what.target
          sketch.enableRenderGroup() // as pixi does with whatever it draws
          bench.stands.add(sketch.renderGroup)
          const picture = new real.Texture({ source: new real.TextureSource({ width: 32, height: 32 }) })
          bench.drawnOn.set(picture, bench.chip)
          return picture
        },
        extract: { canvas: (of: unknown) => ((bench.sat = of), bench.thumbs++, { width: 1, height: 1, getContext: () => null, toDataURL: () => `data:image/png;base64,${bench.thumbs}` }) },
      })
    }
  }
  return { ...pixi, Application }
})
vi.mock('./themeLoader', async () => (await import('./rendererTestkit')).fakeThemeLoader)

let createRenderer: typeof import('./renderer').createRenderer
beforeAll(async () => {
  ;({ createRenderer } = await import('./renderer'))
})
beforeEach(() => {
  Object.assign(bench, { lost: false, chip: 1, drawnOn: new WeakMap(), onDraw: undefined, thumbs: 0, sat: undefined, stands: new Set() })
  history.replaceState(null, '', '/')
  document.body.innerHTML = ''
})
afterEach(() => vi.restoreAllMocks())

const takes = (): void => {
  bench.lost = true
  bench.canvas!.dispatchEvent(new Event('webglcontextlost'))
}
const gives = (): void => {
  bench.lost = false
  bench.chip++
  bench.canvas!.dispatchEvent(new Event('webglcontextrestored'))
}
const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0))
}

const ME = { x: 20, y: 15 }
const aboard = async () => {
  const s = new HostSession(7, { sample: emptyInput })
  s.world = worldFromRows(walledRoom(40, 30), { hostile: false })
  s.self = spawnPlayer(s.world, 0, ME.x, ME.y)
  arm(s.self, 'rivetDriver')
  for (const [i, kind] of ['mutant', 'brute', 'civilian'].entries()) spawnNpc(s.world, kind, ME.x + 2 + i * 2, ME.y)
  const renderer = await createRenderer(document.body)
  renderer.setLevel({ ...s.world.level, spawn: ME })
  const placed = vi.spyOn(renderer.camera, 'apply')
  const tick = (...events: SimEvent[]): void => {
    s.world.tick++
    renderer.draw({ ...s.renderView(), eventLog: undefined, events } as RenderView, 0.5, 1 / 30)
  }
  for (let i = 0; i < 3; i++) tick()
  /** On which chip each picture on the glass was drawn. */
  const chips = (): Record<number, number> => {
    const found: Record<number, number> = {}
    const look = (c: Container): void => {
      const on = bench.drawnOn.get((c as Sprite).texture as Texture | undefined ?? {})
      if (on !== undefined) found[on] = (found[on] ?? 0) + 1
      for (const child of c.children) look(child as Container)
    }
    look(bench.stage as Container)
    look(placed.mock.lastCall![0].parent!)
    return found
  }
  return { renderer, s, tick, chips }
}

describe('when the phone takes the picture', () => {
  it('nothing on the glass is from the chip before, not the floor, nor a body, nor a shot, nor the fire', async () => {
    const { renderer, s, tick, chips } = await aboard()
    spawnProjectile(s.world, s.self!, 5, 8, 30)
    tick(
      { type: 'explosion', x: ME.x + 2, y: ME.y, radius: 2 },
      { type: 'hit', x: ME.x + 2, y: ME.y, targetId: s.world.entities.find((e) => e.ai)!.id, amount: 5 },
    )
    tick()
    const before = chips()
    expect(Object.keys(before)).toEqual(['1'])
    expect(before[1]).toBeGreaterThan(900) // the floor alone
    takes()
    expect(renderer.pictureGone).toBe(true)
    tick()
    gives()
    await settle()
    expect(renderer.pictureGone).toBe(false)
    tick()
    const after = chips()
    expect(Object.keys(after)).toEqual(['2'])
    expect(after[2]).toBeGreaterThan(900)
  })

  it('it goes again before all is drawn: the third chip has all of it', async () => {
    const { renderer, tick, chips } = await aboard()
    takes()
    gives()
    let pictures = 0
    bench.onDraw = () => {
      if (++pictures === 5) takes()
    }
    await settle()
    expect(pictures).toBeGreaterThan(5)
    expect(renderer.pictureGone).toBe(true)
    gives()
    await settle()
    tick()
    expect(renderer.pictureGone).toBe(false)
    expect(Object.keys(chips())).toEqual(['3'])
  })

  it('while the art is still being drawn for the first time: it is drawn once more', async () => {
    let pictures = 0
    bench.onDraw = () => {
      if (++pictures !== 5) return
      takes()
      gives()
    }
    const { renderer, tick, chips } = await aboard()
    await settle()
    tick()
    expect(renderer.pictureGone).toBe(false)
    expect(Object.keys(chips())).toEqual(['2'])
  })

  it('a theme chosen in the same breath waits its turn, and both are done', async () => {
    const { renderer, tick, chips } = await aboard()
    let atOnce = 0
    let most = 0
    const order: number[] = []
    bench.onDraw = () => {
      most = Math.max(most, ++atOnce)
      order.push(bench.chip)
      atOnce--
    }
    const theme = renderer.setTheme('swampspace')
    takes()
    gives()
    await theme
    await settle()
    tick()
    expect(renderer.pictureGone).toBe(false)
    expect(Object.keys(chips())).toEqual(['2'])
    expect(order).toEqual([...order].sort())
  })

  it('a theme chosen while it is being drawn is the one they get, however slow the drawing', async () => {
    const { fakeThemeLoader } = await import('./rendererTestkit')
    const { Texture } = await import('pixi.js')
    const { renderer } = await aboard()
    const chosen: never[] = []
    const [old, fresh] = [new Texture(), new Texture()]
    vi.spyOn(fakeThemeLoader, 'loadThemeChain').mockResolvedValue(chosen)
    vi.spyOn(fakeThemeLoader, 'loadSpriteTextures').mockImplementation((async (_: unknown, chain: unknown) => {
      if (chain !== chosen) for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
      return { items: { coilRepeater: chain === chosen ? fresh : old } }
    }) as never)
    takes()
    gives()
    await renderer.setTheme('swampspace')
    await settle()
    renderer.weaponThumb('coilRepeater')
    expect(bench.sat).toBe(fresh)
  })

  it('lets go of the white copies of the old art, which are on the chip as well', async () => {
    await aboard()
    const cleared = vi.spyOn(WhiteFrames.prototype, 'clear')
    takes()
    gives()
    await settle()
    expect(cleared).toHaveBeenCalledTimes(1)
  })

  it('asks for no file: with no signal it is drawn from what is there', async () => {
    const { renderer } = await aboard()
    const { fakeThemeLoader } = await import('./rendererTestkit')
    const manifests = vi.spyOn(fakeThemeLoader, 'loadThemeChain')
    takes()
    gives()
    await settle()
    expect(manifests).not.toHaveBeenCalled()
    expect(renderer.pictureGone).toBe(false)
  })
})

describe('the first drawing of it all', () => {
  it('needs a stand or two, not one for each picture', async () => {
    let pictures = 0
    bench.onDraw = () => void pictures++
    await aboard()
    expect(pictures).toBeGreaterThan(20)
    expect(bench.stands.size).toBeLessThan(4)
  })
})

describe('a card asked for while it is gone', () => {
  const card = (src: string): HTMLImageElement => {
    const img = document.createElement('img')
    img.src = src
    document.body.append(img)
    return img
  }

  it('gets its thing and its gun when the picture is back, and nothing blank is kept', async () => {
    const { fakeThemeLoader } = await import('./rendererTestkit')
    const { Texture } = await import('pixi.js')
    vi.spyOn(fakeThemeLoader, 'loadSpriteTextures').mockResolvedValue({ items: { coilRepeater: Texture.WHITE } })
    const { renderer } = await aboard()
    takes()
    const [door, gun] = [card(renderer.entityThumb('door')!), card(renderer.weaponThumb('coilRepeater')!)]
    expect(bench.thumbs).toBe(0)
    expect([door.src, gun.src].every((s) => s.startsWith('data:image/gif'))).toBe(true)
    gives()
    await settle()
    expect(door.src).toBe(renderer.entityThumb('door'))
    expect(gun.src).toBe(renderer.weaponThumb('coilRepeater'))
    expect(door.src).toMatch(/^data:image\/png/)
    expect(gun.src).not.toBe(door.src)
  })

  it('a gun nobody has drawn has its sign in the dark too, and not an empty place', async () => {
    const { renderer } = await aboard()
    takes()
    expect(renderer.weaponThumb('coilRepeater')).toBeUndefined()
  })

  it('one that has its picture already keeps it: it is not on the chip', async () => {
    const { renderer } = await aboard()
    const had = renderer.entityThumb('door')
    takes()
    expect(renderer.entityThumb('door')).toBe(had)
    gives()
    await settle()
    expect(renderer.entityThumb('door')).toBe(had)
  })
})

describe('the words on the glass', () => {
  it('are written anew, on the stage and in the station', async () => {
    const { renderer, tick } = await aboard()
    const { Text } = await import('pixi.js')
    const [sign, tag] = [new Text({ text: 'Pick lock' }), new Text({ text: '30' })]
    const placed = vi.spyOn(renderer.camera, 'apply')
    tick()
    ;(bench.stage as Container).addChild(sign)
    placed.mock.lastCall![0].parent!.addChild(tag)
    const again = [vi.fn(), vi.fn()]
    placed.mock.lastCall![0].parent!.removeFromParent() // as it is while the ripples are drawn: a picture of its own
    for (const [i, t] of [sign, tag].entries()) t.on('unload' as never, again[i])
    takes()
    gives()
    await settle()
    for (const f of again) expect(f).toHaveBeenCalled()
  })
})
