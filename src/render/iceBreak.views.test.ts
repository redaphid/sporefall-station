// The boiler man has a gun that makes winter. What stands in front of it stands very
// still, and with the next shot there is nobody there any more, only ice.
//
// The real sim freezes and shoots, the real entity layer draws, on the shipped frames.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Sprite, Texture } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { isSolidTile } from '../game/levelgen/level'
import { spawnNpc } from '../game/populate'
import { spawnPlayer } from '../game/player'
import { arm, walledRoom, worldFromRows } from '../game/testkit'
import type { World } from '../game/world'
import { applyDamage } from '../game/systems/combat'
import { freeze } from '../game/systems/interactions'
import { runVerb } from '../debug/verbs'
import { fakeArt, tank, trace, type Scene, type TraceOpts } from './animTestkit'
import { CHAR_PX, TILE_PX, type ArtRegistry } from './art'
import { ICE, type Pixels } from './iceBreak'
import { decodePng } from './pngTestkit'
import type { EntityViews } from './sprites'

const PACK = join(process.cwd(), 'public', 'themes', 'swampspace')
const manifest = JSON.parse(readFileSync(join(PACK, 'manifest.json'), 'utf8')) as { sprites: Record<string, string> }
const pixelsOf = (t: Texture): Pixels => {
  const [kind, dir] = t.label!.split('.')
  const p = decodePng(readFileSync(join(PACK, manifest.sprites[`char.${kind}.${dir}-idle`])))
  return { data: p.rgba, w: p.width, h: p.height }
}
const art: ArtRegistry = { ...fakeArt({}, {}, {}, undefined, CHAR_PX), bodyPixels: pixelsOf }

interface Peek {
  id: number
  start: number
  sprite: Sprite
  body?: unknown
  ice?: { pieces: { sprite: Sprite }[] }
}
const ghosts = (v: EntityViews): Peek[] => (v as unknown as { ghosts: Peek[] }).ghosts

/** One of `kind`, `x` across a room of twenty by ten, and a rivet on its way. */
const scene = (kind: string, o: { x?: number; hp?: number; cold?: boolean; n?: number } = {}): Scene => {
  const w = worldFromRows(walledRoom(20, 10), { seed: 5 })
  const p = tank(w, (o.x ?? 10) - 4, 5.5)
  arm(p, 'rivetDriver')
  const m = spawnNpc(w, kind, o.x ?? 10, 5.5)
  Object.assign(m, { speed: 0 })
  Object.assign(m.health!, { max: o.hp ?? 24, hp: o.hp ?? 24 })
  if (o.cold ?? true) freeze(w, m)
  return { w, focus: [m], before: () => {}, n: o.n ?? 120, inputs: new Map([[0, { attack: true, aimX: 1, aimY: 0 }]]) }
}
type Bit = ReturnType<typeof pick>
/** What lay about, tick by tick, from the first tick that it did. */
const film = (s: Scene, opts: TraceOpts = {}, a = art): { tick: number; ice: Bit[]; whole: boolean; thrown: boolean }[] => {
  const out: { tick: number; ice: Bit[]; whole: boolean; thrown: boolean }[] = []
  trace(s, a, {
    tumble: true,
    slam: true,
    ...opts,
    inspect: (v, tick) => {
      const g = ghosts(v).find((x) => x.id === s.focus[0].id)
      if (g) out.push({ tick, ice: g.ice?.pieces.map((p) => pick(p.sprite)) ?? [], whole: g.sprite.visible, thrown: !!g.body })
      opts.inspect?.(v, tick)
    },
  })
  return out
}
const pick = (s: Sprite) => ({ x: s.position.x, y: s.position.y, rotation: s.rotation, alpha: s.alpha, zIndex: s.zIndex, w: s.texture.width, sx: s.scale.x })

describe('a frozen body that dies of the blow', () => {
  it('leaves pieces and no corpse, for as long as a corpse would lie, and then nothing', () => {
    for (const kind of ['mutant', 'sporeling', 'lobber', 'gloamhound']) {
      const f = film(scene(kind))
      expect(f.length, kind).toBe(ICE.ends)
      for (const t of f) {
        expect(t.whole).toBe(false)
        expect(t.thrown).toBe(false)
        expect(t.ice.length).toBeGreaterThanOrEqual(5)
      }
      expect(f.at(-1)!.ice[0].alpha).toBeLessThan(0.2)
    }
  })

  it('one that was not frozen falls as it always did', () => {
    const f = film(scene('mutant', { cold: false, hp: 10 }))
    expect(f.length).toBeGreaterThan(10)
    for (const t of f) expect([t.ice.length, t.whole, t.thrown]).toEqual([0, true, true])
  })

  it('one that lives through it is still there', () => {
    const s = scene('mutant', { hp: 4000, n: 60 })
    expect(film(s)).toEqual([])
    expect(s.focus[0].health!.hp).toBeLessThan(4000)
  })

  it('a drone too: no wreck comes down', () => {
    const hover: ArtRegistry = { ...fakeArt({}, {}, { mutant: 'spore-drone' }, undefined, CHAR_PX), bodyPixels: pixelsOf }
    for (const t of film(scene('mutant'), {}, hover)) expect([t.thrown, t.ice.length > 4]).toEqual([false, true])
  })

  it('whoever is drawn larger leaves larger pieces', () => {
    const size = (kind: string): number => film(scene(kind))[0].ice[0].sx
    expect(size('bellwether')).toBeCloseTo(1.15)
    expect(size('mutant')).toBe(1)
  })

  it('the pieces go the way of the shot, and none lies over a wall', () => {
    for (const x of [10, 18.6, 1.4 + 4]) {
      const s = scene('mutant', { x })
      const end = film(s)[ICE.lies - 2].ice
      const mean = end.reduce((a, p) => a + p.x / TILE_PX, 0) / end.length
      if (x === 10) expect(mean).toBeGreaterThan(x + 0.4)
      for (const p of end) expect(isSolidTile(s.w.level, Math.floor(p.x / TILE_PX), Math.floor(p.y / TILE_PX))).toBe(false)
    }
  })

  it('a slow phone sees the same, and one that was away for a second still sees some of it', () => {
    const every = new Map(film(scene('mutant')).map((t) => [t.tick, t]))
    const slow = film(scene('mutant'), { stride: 7 })
    expect(slow.length).toBeGreaterThan(5)
    // From the moment both see it: the slow one may begin later, never differently cut.
    for (const t of slow) expect(t.ice.map((p) => p.w)).toEqual(every.get(t.tick)?.ice.map((p) => p.w) ?? t.ice.map((p) => p.w))
    const late = scene('mutant')
    const shoot = late.inputs!
    expect(film({ ...late, inputs: undefined, inputsAt: (i) => (i < 40 ? new Map() : shoot) }, { stride: 30 })[0]?.ice.length).toBeGreaterThan(4)
  })

  it('where nobody can read the picture, or nobody told, it falls like the others', () => {
    for (const f of [film(scene('mutant'), {}, { ...art, bodyPixels: () => undefined }), film(scene('mutant'), { events: 'none' })]) {
      expect(f.length).toBeGreaterThan(5)
      for (const t of f) expect([t.ice.length, t.whole]).toEqual([0, true])
    }
  })
})

describe('on the floor', () => {
  it('what it dropped lies on top of the ice, and so does everybody who walks over it', () => {
    const s = scene('mutant')
    runVerb(s.w, 'spawn pickup medkit 10.4 5')
    const loot = s.w.entities.at(-1)!
    expect(loot.kind).toBe('pickup')
    let lay = 0
    film(s, {
      inspect: (v) => {
        const g = ghosts(v).find((x) => x.ice)
        const on = (v as unknown as { views: Map<number, { sprite: Sprite }> }).views.get(loot.id)?.sprite
        if (!g || !on) return
        for (const p of g.ice!.pieces) if (p.sprite.tint !== 0xffffff) {
          lay++
          expect(p.sprite.zIndex).toBeLessThan(on.zIndex)
          expect(p.sprite.zIndex).toBeLessThan(0)
        }
      },
    })
    expect(lay).toBeGreaterThan(100)
  })

  it('they are cut while they stand frozen, a few a frame, and nothing is left for the blow', () => {
    const s = scene('mutant', { n: 60, hp: 10, cold: false })
    s.inputs = undefined
    const crowd = Array.from({ length: 20 }, (_, i) => spawnNpc(s.w, i % 2 ? 'sporeling' : 'mutant', 3 + (i % 10) * 1.4, i < 10 ? 2.5 : 7.5))
    for (const e of crowd) Object.assign(e, { speed: 0, health: { hp: 10, max: 10, iframes: 0 } })
    s.before = (i) => {
      if (i === 5) for (const e of crowd) freeze(s.w, e)
      if (i === 40) inTick(s.w, () => crowd.forEach((e) => applyDamage(s.w, e, 14, e.pos.x - 1, e.pos.y, 1, 0)))
    }
    const reads: number[] = []
    let now = 0
    let broke = 0
    trace({ ...s, focus: [] }, { ...art, bodyPixels: (t) => (reads.push(now), pixelsOf(t)) }, {
      tumble: true,
      inspect: (v, tick) => {
        now = tick + 1
        broke = Math.max(broke, ghosts(v).filter((g) => g.ice).length)
      },
    })
    expect(broke).toBe(20)
    expect(reads.length).toBe(20)
    expect(Math.max(...reads.map((t) => reads.filter((u) => u === t).length))).toBe(3)
    expect(Math.max(...reads)).toBeLessThan(20)
  })

  it('a massacre is a heap of twenty-four, and everything is given back', () => {
    const s = scene('mutant', { n: 110 })
    const crowd = Array.from({ length: 40 }, (_, i) => spawnNpc(s.w, 'sporeling', 3 + (i % 12), 2 + Math.floor(i / 12) * 0.8))
    for (const e of crowd) {
      e.health!.hp = e.health!.max = 10
      freeze(s.w, e)
    }
    s.inputs = undefined
    s.before = (i) => {
      if (i === 5) inTick(s.w, () => crowd.forEach((e) => applyDamage(s.w, e, 14, e.pos.x - 1, e.pos.y, 1, 0)))
    }
    let most = 0
    let left = 0
    const none: Entity[] = []
    trace({ ...s, focus: none }, art, {
      tumble: true,
      inspect: (v) => {
        most = Math.max(most, ghosts(v).filter((g) => g.ice).length)
        left = v.root.children.filter((c) => c.visible && (c as Sprite).texture?.source?.uploadMethodId === 'buffer').length
      },
    })
    expect(most).toBe(24)
    expect(left).toBe(0)
  })
})

/** Done inside the coming tick, as a blast does it: what is said between two ticks is lost. */
const inTick = (w: World, act: () => void): void => {
  let tick = w.tick
  Object.defineProperty(w, 'tick', {
    configurable: true,
    enumerable: true,
    get: () => tick,
    set: (v: number) => {
      tick = v
      Object.defineProperty(w, 'tick', { configurable: true, enumerable: true, writable: true, value: v })
      act()
    },
  })
}

describe('a friend', () => {
  it('never goes to pieces: not when they can be picked up again, and not when it is for good', () => {
    for (const revivesLeft of [3, 0]) {
      const w = worldFromRows(walledRoom(20, 10), { seed: 5 })
      w.revivesLeft = revivesLeft
      tank(w, 15, 5.5)
      const friend = spawnPlayer(w, 1, 10, 5.5)
      Object.assign(friend.health!, { hp: 5, iframes: 0 })
      freeze(w, friend)
      const before = (i: number): void => void (i === 3 && inTick(w, () => applyDamage(w, friend, 50, 9, 5.5, 1, 0)))
      let [ice, whole] = [0, 0]
      trace({ w, focus: [friend], before, n: 20, inputs: new Map([0, 1].map((i) => [i, { moveX: 0.1 }])) }, art, {
        tumble: true,
        inspect: (v) => ghosts(v).forEach((g) => (g.ice ? ice++ : whole++)),
      })
      expect(friend.health!.hp).toBe(0)
      expect([!!friend.playerCtl!.downed, !!friend.dead, whole > 0]).toEqual(revivesLeft ? [true, false, false] : [false, true, true])
      expect(ice).toBe(0)
    }
  })
})
