// A hatch goes, forty cells fill with spores at once, and the phone stood still for
// three quarters of a second while it drew them: just when you should be running.
// Pictures are baked a little at a time now, from the moment the floor is up.

import { Container, Texture, type Sprite } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity } from '../game/entity'
import { spawnPlayer } from '../game/player'
import { walledRoom, worldFromRows } from '../game/testkit'
import { BAKE_MS, bakeAhead, bakeClip, ClipBook, type ClipSet, type Half } from './cellClips'
import { fakeArt, trace } from './animTestkit'
import { FLAME, flameFrame, fireTexture, FireLayer } from './phosphorFire'
import { CLOUD, cloudFrame, cloudTexture, SporeLayer } from './sporeCloud'

interface Page {
  variant: number
  frame: number
  half: Half
  level: number
}
/** A book whose pages say which they are, on a clock that only baking moves. */
const rig = (size: Partial<ClipSet> = {}, cost: (nth: number) => number = () => 0.5) => {
  const time = { now: 1000 }
  const baked: Page[] = []
  const pages = new Map<Texture, Page>()
  const book = new ClipBook({
    variants: 3,
    frames: 8,
    levels: 2,
    ...size,
    bake: (variant, frame, half, level) => {
      time.now += cost(baked.length)
      const t = new Texture()
      const page = { variant, frame, half, level }
      pages.set(t, page)
      baked.push(page)
      return t
    },
  })
  return { time, baked, book, clock: () => time.now, lend: (...a: Parameters<ClipBook['lend']>) => pages.get(book.lend(...a))! }
}
const ALL = 3 * 8 * 2 * 2

describe('a frame bakes no more than its share', () => {
  /** What each frame spends until it is all baked. */
  const frames = (cost: (nth: number) => number, size: Partial<ClipSet> = {}): { spent: number[]; baked: Page[] } => {
    const { time, baked, book, clock } = rig(size, cost)
    const spent: number[] = []
    while (!book.done) {
      const from = time.now
      bakeAhead([book], clock)
      spent.push(time.now - from)
      expect(spent.length).toBeLessThan(10_000)
    }
    return { spent, baked }
  }

  it('quick pages: as many as fit, and not one more', () => {
    for (const ms of [0.1, 0.3, 0.5, 0.7, 0.99]) {
      const { spent } = frames(() => ms)
      expect(Math.max(...spent), `${ms}`).toBeLessThanOrEqual(BAKE_MS + 1e-6)
      expect(spent[0], `${ms}`).toBeGreaterThan(BAKE_MS - ms - 1e-6)
    }
  })

  it('a page that takes longer than the whole share: one a frame, so a slow phone gets there too', () => {
    const { spent } = frames(() => BAKE_MS * 3)
    expect(new Set(spent.map((ms) => ms.toFixed(3)))).toEqual(new Set([(BAKE_MS * 3).toFixed(3)]))
    expect(spent.length).toBe(ALL)
  })

  it('one that stalls costs its own frame and no other', () => {
    const { spent } = frames((n) => (n === 20 ? 30 : 0.4))
    expect(spent.filter((ms) => ms > BAKE_MS + 1e-6)).toHaveLength(1)
  })

  it('a clock that stands still (some browsers blur it) does not bake for ever', () => {
    const { spent, baked } = frames(() => 0)
    expect(spent).toHaveLength(1)
    expect(baked).toHaveLength(ALL)
  })

  it('every page once, and when they are done nothing more', () => {
    const { baked } = frames(() => 0.6)
    expect(new Set(baked.map((p) => JSON.stringify(p))).size).toBe(ALL)
    expect(baked).toHaveLength(ALL)
    const { time, book, clock } = rig()
    while (!book.done) bakeAhead([book], clock)
    const at = time.now
    bakeAhead([book], clock)
    expect(time.now).toBe(at)
  })

  it('no books, or an empty one: nothing to do, nothing to open', () => {
    const { book, baked, clock } = rig({ variants: 0 })
    book.open()
    bakeAhead([book], clock)
    bakeAhead([], clock)
    expect(book.done).toBe(true)
    expect(baked).toEqual([])
  })

  it('a few frames of everything before all the frames of anything', () => {
    const { baked } = frames(() => 0.6, { frames: 24 })
    const kinds = 3 * 2 * 2
    const of = (from: number): Set<number> => new Set(baked.slice(from, from + kinds).map((p) => p.frame))
    expect([of(0), of(kinds), of(kinds * 2), of(kinds * 3)].map((s) => [...s])).toEqual([[0], [12], [6], [18]])
  })

  it('what is on screen first; else the two of them side by side', () => {
    const [a, b] = [rig(), rig()]
    b.book.open()
    b.lend(2, 5, 'front', 1)
    for (let i = 0; i < 4; i++) {
      b.book.wanted = true
      bakeAhead([a.book, b.book], b.clock)
    }
    expect(a.baked).toHaveLength(0)
    expect(b.baked.length).toBeGreaterThan(10)
    const [c, d] = [rig(), rig()]
    for (let i = 0; i < 20; i++) bakeAhead([c.book, d.book], () => c.time.now + d.time.now)
    expect(Math.abs(c.baked.length - d.baked.length)).toBeLessThanOrEqual(1)
    expect(c.baked.length).toBeGreaterThan(20)
  })
})

// A shell came down on a phone that was still drawing its fires, and the picture of
// the bang was drawn while the bang was on. A blast does not wait to be ready.
describe('what plays once cannot be lent, so it is not left to the last', () => {
  it('is baked in the order it plays, both halves and every size of a picture together', () => {
    const { book, baked, clock } = rig({ once: true, variants: 1, frames: 10 }, () => BAKE_MS * 3)
    while (!book.done) bakeAhead([book], clock)
    expect(baked.map((p) => p.frame)).toEqual(Array.from({ length: 40 }, (_, i) => Math.floor(i / 4)))
    expect(new Set(baked.map((p) => JSON.stringify(p))).size).toBe(40)
  })

  it('before what can be, even with that on screen and wanting its own', () => {
    const [fire, blast] = [rig({ levels: 3 }, () => 5), rig({ once: true, variants: 1 }, () => 5)]
    const clock = (): number => fire.time.now + blast.time.now
    fire.book.open()
    const opened = fire.baked.length
    for (let i = 0; i < 1 * 8 * 2 * 2; i++) {
      expect(fire.baked).toHaveLength(opened)
      fire.lend(2, 5, 'front', 1)
      bakeAhead([fire.book, blast.book], clock)
      expect(blast.baked).toHaveLength(i + 1)
    }
    bakeAhead([fire.book, blast.book], clock)
    expect(blast.book.done).toBe(true)
    expect(fire.baked).toHaveLength(opened + 1)
  })

  it('what was asked for is what is baked, and then the rest, every one of them once', () => {
    const { book, baked, lend } = rig()
    book.open()
    lend(2, 5, 'front', 0)
    lend(1, 7, 'behind', 1)
    book.bakeNext()
    expect(baked.at(-1)).toEqual({ variant: 1, frame: 7, half: 'behind', level: 1 })
    expect(lend(1, 7, 'behind', 1)).toEqual({ variant: 1, frame: 7, half: 'behind', level: 1 })
    book.bakeNext() // nobody has asked since
    expect(baked.at(-1)).toMatchObject({ frame: 0 })
    for (let i = 0; !book.done; i++) {
      lend(i % 3, (i * 5) % 8, i % 2 ? 'front' : 'behind', i % 2)
      book.bakeNext()
    }
    expect(baked).toHaveLength(ALL)
    expect(new Set(baked.map((p) => JSON.stringify(p))).size).toBe(ALL)
  })

  it('and if somebody else drew it in the meantime, the next one is', () => {
    const { book, baked, lend } = rig()
    book.open()
    lend(1, 7, 'behind', 1)
    book.exact(1, 7, 'behind', 1)
    book.bakeNext()
    expect(baked).toHaveLength(4)
    expect(baked.at(-1)).toMatchObject({ frame: 0 })
  })

  it('who wanted one a frame ago has to want it again', () => {
    const { book, clock, lend } = rig()
    book.open()
    lend(2, 5, 'front', 1)
    expect(book.wanted).toBe(true)
    bakeAhead([book], clock)
    expect(book.wanted).toBe(false)
  })

  it('and the fires are all there in the end', () => {
    const [fire, blast] = [rig(), rig({ once: true, variants: 1 })]
    const clock = (): number => fire.time.now + blast.time.now
    for (let i = 0; i < 1000 && !(fire.book.done && blast.book.done); i++) bakeAhead([fire.book, blast.book], clock)
    expect([fire.baked.length, blast.baked.length]).toEqual([ALL, 32])
  })
})

describe('whoever asks early is lent the nearest page', () => {
  it('once open, never a blank and never a page baked on the spot', () => {
    const { book, baked, lend } = rig()
    book.open()
    expect(baked).toHaveLength(2)
    for (let v = 0; v < 3; v++) for (let f = 0; f < 8; f++) for (const half of ['behind', 'front'] as const) for (const l of [0, 1]) expect(lend(v, f, half, l).half).toBe(half)
    expect(baked).toHaveLength(2)
    expect(book.wanted).toBe(true)
  })

  it('never opened: it bakes the one it is asked for, and lends that', () => {
    const { baked, lend } = rig()
    expect(lend(1, 3, 'behind', 1)).toEqual({ variant: 1, frame: 3, half: 'behind', level: 1 })
    expect(lend(2, 7, 'behind', 0)).toEqual({ variant: 1, frame: 3, half: 'behind', level: 1 })
    expect(baked).toHaveLength(1)
  })

  it('its own clip before another, the nearest frame round the loop, and the height it asked for before a taller', () => {
    const { book, lend } = rig()
    book.open()
    book.exact(1, 1, 'behind', 1)
    book.exact(1, 5, 'behind', 1)
    expect(lend(1, 7, 'behind', 1)).toMatchObject({ variant: 1, frame: 1 })
    expect(lend(1, 6, 'behind', 1)).toMatchObject({ variant: 1, frame: 5 })
    expect(lend(2, 7, 'behind', 1).frame).toBe(0)
    expect(lend(1, 1, 'behind', 0).level).toBe(1)
    book.exact(2, 4, 'behind', 0)
    expect(lend(1, 1, 'behind', 0)).toMatchObject({ variant: 2, frame: 4, level: 0 })
  })

  it('never a lower one: a fire that looks nearly out, and is not, is a trap', () => {
    const { book, clock, lend } = rig({ levels: 3 })
    for (const half of ['behind', 'front'] as const) for (let v = 0; v < 3; v++) for (let f = 0; f < 8; f++) book.exact(v, f, half, 0)
    expect(lend(1, 3, 'front', 1).level).toBe(1) // not one of the low ones: baked for the occasion
    while (!book.done) {
      for (const level of [0, 1, 2]) expect(lend(2, 5, 'behind', level).level).toBeGreaterThanOrEqual(level)
      bakeAhead([book], clock)
    }
    expect(lend(2, 5, 'behind', 1)).toEqual({ variant: 2, frame: 5, half: 'behind', level: 1 })
  })
})

describe('the first fire, and the first hatch', () => {
  const cells = (kind: 'fire' | 'spore'): Entity[] =>
    Array.from({ length: 40 }, (_, i) => Object.assign(makeEntity('fire', kind, 1.5 + (i % 8), 1.5 + Math.floor(i / 8), 0.4), { id: i + 7, ...(kind === 'fire' ? { fire: { fuel: 360 } } : {}) }))
  const LAYERS = { fire: FireLayer, spore: SporeLayer }

  it('on a quiet floor, with nothing alight, the game gets them ready a little a frame', () => {
    const books = [new FireLayer(new Container()).book, new SporeLayer(new Container()).book]
    const left = (): number => books[0].left + books[1].left
    const from = left()
    const w = worldFromRows(walledRoom(12, 12), { seed: 4 })
    trace({ w, focus: [spawnPlayer(w, 0, 5.5, 5.5)], before: () => {}, n: 60 }, fakeArt())
    expect(left()).toBeLessThan(from)
    expect(left()).toBeGreaterThan(from / 2)
  })

  it.each(['fire', 'spore'] as const)('forty cells of %s in one tick bake nothing in that tick, and none of them is blank', (kind) => {
    const root = new Container()
    const layer = new LAYERS[kind](root)
    const before = layer.book.left
    expect(before).toBeGreaterThan(0.5)
    for (let i = 0; i < 12; i++) {
      layer.update(i === 0 ? [] : cells(kind), 100 + i, 0, i === 0)
      expect(layer.book.left).toBe(before)
      if (i === 0) continue
      expect(root.children).toHaveLength(80)
      for (const s of root.children as Sprite[]) expect(s.texture.label).toBe(kind === 'fire' ? 'phosphor-fire' : 'spore-cloud')
    }
    while (!layer.book.done) bakeAhead([layer.book], () => 0)
    layer.update(cells(kind), 200, 0, false)
    layer.book.wanted = false
    layer.update(cells(kind), 201, 0, false)
    expect(layer.book.wanted).toBe(false) // everybody has their own by now
    expect(new Set((root.children as Sprite[]).map((s) => s.texture)).size).toBeGreaterThan(20)
  })
})

describe('bakeClip', () => {
  /** As it was, a pixel at a time and plain to read. */
  const plain = (tones: Uint8Array, w: number, table: readonly number[], alphas: Readonly<Record<number, number>>, x0: number, y0: number, cw: number, ch: number): Uint8Array => {
    const rgba = new Uint8Array(cw * ch * 4)
    for (let i = 0; i < cw * ch; i++) {
      const tone = tones[(y0 + Math.floor(i / cw)) * w + x0 + (i % cw)]
      if (tone === 0) continue
      const [c, a] = [table[tone], alphas[tone] ?? 1]
      rgba.set([(c >> 16) * a, ((c >> 8) & 255) * a, (c & 255) * a, 255 * a], i * 4)
    }
    return rgba
  }

  it('the same picture as the plain way, cut to what is drawn of it', () => {
    const alphas = { 6: 0.55, 7: 0.55 }
    for (const [frame, table] of [
      [flameFrame(FLAME.seeds[2], 5, 'behind'), FLAME.tones],
      [flameFrame(FLAME.seeds[1], 9, 'front', 0), FLAME.tones],
      [cloudFrame(CLOUD.seeds[3], 11, 'behind'), CLOUD.tones],
      [{ w: 3, h: 2, midX: 1, midY: 1, tones: new Uint8Array([0, 0, 0, 0, 0, 3]) }, FLAME.tones],
    ] as const) {
      const { trim, orig, source } = bakeClip(frame, table, 'x', alphas)
      const on = [...frame.tones.keys()].filter((i) => frame.tones[i] > 0)
      const [xs, ys] = [on.map((i) => i % frame.w), on.map((i) => Math.floor(i / frame.w))]
      const min = (a: number[]): number => a.reduce((x, y) => Math.min(x, y))
      const max = (a: number[]): number => a.reduce((x, y) => Math.max(x, y))
      expect([trim!.x, trim!.y, trim!.right, trim!.bottom]).toEqual([min(xs), min(ys), max(xs) + 1, max(ys) + 1])
      expect([orig.width, orig.height]).toEqual([frame.w, frame.h])
      const want = plain(frame.tones, frame.w, table, alphas, trim!.x, trim!.y, trim!.width, trim!.height)
      expect(Buffer.compare(source.resource as Uint8Array, want)).toBe(0)
    }
  })

  it('asked for twice, a picture is the same one, and a card on the menu can have any', () => {
    expect(fireTexture(3, 15, 'front', 1)).toBe(fireTexture(3, 15, 'front', 1))
    expect(cloudTexture(3, 23, 'front')).toBe(cloudTexture(3, 23, 'front'))
  })
})
