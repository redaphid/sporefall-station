// The Alpha takes the shot that would have broken anybody else five times over, looks down
// at what is left of the ice on its shoulders, and comes on.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Sprite, Texture } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import type { Entity } from '../game/entity'
import { spawnNpc } from '../game/populate'
import { spawnPlayer } from '../game/player'
import { applyDamage } from '../game/systems/combat'
import { freeze } from '../game/systems/interactions'
import { walledRoom, worldFromRows } from '../game/testkit'
import type { World } from '../game/world'
import { fakeArt, trace, type Scene, type TraceOpts } from './animTestkit'
import { CHAR_PX, type ArtRegistry } from './art'
import { chipsOf, ICE, piecesOf, type Pixels } from './iceBreak'
import { decodePng } from './pngTestkit'
import type { EntityViews } from './sprites'

const PACK = join(process.cwd(), 'public', 'themes', 'swampspace')
const manifest = JSON.parse(readFileSync(join(PACK, 'manifest.json'), 'utf8')) as { sprites: Record<string, string> }
const frame = (kind: string, dir = 'e'): Pixels => {
  const p = decodePng(readFileSync(join(PACK, manifest.sprites[`char.${kind}.${dir}-idle`])))
  return { data: p.rgba, w: p.width, h: p.height }
}
const art: ArtRegistry = { ...fakeArt({}, {}, {}, undefined, CHAR_PX), bodyPixels: (t: Texture) => frame(...(t.label!.split('.').slice(0, 2) as [string, string])) }

interface Coat {
  start: number
  ice: { pieces: { sprite: Sprite }[] }
}
const peek = (v: EntityViews) => v as unknown as { coats: Coat[]; ghosts: { ice?: unknown }[]; views: Map<number, { sprite: Sprite }> }

/** What is said between two ticks is lost: a blow lands inside one. */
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

const FROST = 5
const BLOW = 20
const room = (hp = 4000, blow: ((w: World, e: Entity) => void) | null = (w, e) => applyDamage(w, e, 14, e.pos.x - 1, e.pos.y, 1, 0), n = 110): Scene => {
  const w = worldFromRows(walledRoom(20, 10), { seed: 5, hostile: false })
  const e = spawnNpc(w, 'boss', 10, 5.5)
  Object.assign(e, { speed: 0, health: { hp, max: hp, iframes: 0 } })
  return {
    w,
    focus: [e],
    n,
    before: (i) => {
      if (i === FROST) freeze(w, e)
      if (i === BLOW && blow) inTick(w, () => blow(w, e))
    },
  }
}
const film = (s: Scene, opts: TraceOpts = {}): { tick: number; coats: number; chips: { x: number; y: number; z: number; w: number }[]; there: boolean; broke: boolean }[] => {
  const out: ReturnType<typeof film> = []
  trace(s, art, {
    tumble: true,
    ...opts,
    inspect: (v, tick) => {
      const p = peek(v)
      out.push({
        tick,
        coats: p.coats.length,
        chips: p.coats.flatMap((c) => c.ice.pieces.map(({ sprite: q }) => ({ x: q.position.x, y: q.position.y, z: q.zIndex, w: q.texture.width }))),
        there: p.views.get(s.focus[0].id)?.sprite.visible === true,
        broke: p.ghosts.some((g) => g.ice),
      })
      opts.inspect?.(v, tick)
    },
  })
  return out
}

describe('a blow on one too tough to break', () => {
  it('only the ice comes off: chips fly, the body stands there, and the floor is clean again', () => {
    const f = film(room())
    const first = f.findIndex((t) => t.coats > 0)
    expect(first).toBe(BLOW)
    expect(f.every((t) => t.there && !t.broke)).toBe(true)
    expect(f[first].chips.length).toBeGreaterThanOrEqual(5)
    expect(f[first].chips.length).toBeLessThanOrEqual(ICE.chips.most)
    const moved = f[first + 4].chips.filter((c, i) => Math.hypot(c.x - f[first].chips[i].x, c.y - f[first].chips[i].y) > 1)
    expect(moved.length).toBeGreaterThan(3)
    expect(f.at(-1)!.coats).toBe(0)
  })

  it('no chip as large as a piece of one that broke', () => {
    const whole = piecesOf(frame('mutant'), CHAR_PX, 7)
    const chips = chipsOf(whole)
    const area = (ps: { tones: Uint8Array }[]): number[] => ps.map((p) => p.tones.filter(Boolean).length)
    expect(chips.length).toBeGreaterThan(4)
    expect(Math.max(...area(chips))).toBeLessThanOrEqual(69)
    expect(Math.max(...area(chips))).toBeLessThan(0.8 * Math.max(...area(whole)))
    // And each is a bit of the body's rim: nothing where there was no body.
    for (const c of chips) {
      const from = whole.filter((p) => c.left >= p.left && c.top >= p.top && c.left + c.w <= p.left + p.w && c.top + c.h <= p.top + p.h)
      expect(from.some((p) => c.tones.every((t, k) => !t || p.tones[(c.top - p.top + Math.floor(k / c.w)) * p.w + c.left - p.left + (k % c.w)] > 0))).toBe(true)
    }
    expect(chipsOf([])).toEqual([])
  })

  it('ice that melts leaves nothing, whatever happens to it afterwards', () => {
    expect(film(room(4000, null, 260)).every((t) => t.coats === 0)).toBe(true)
    const late = room(4000, null, 260)
    const before = late.before
    let melted = 0
    late.before = (i) => {
      before(i)
      const e = late.focus[0]
      if (i > FROST + 1 && !e.fx?.frozen && !melted) melted = i
      if (melted && i === melted + 12) inTick(late.w, () => applyDamage(late.w, e, 14, 9, 5.5, 1, 0))
    }
    expect(film(late).every((t) => t.coats === 0)).toBe(true)
    expect(melted).toBeGreaterThan(0)
  })

  it('one that dies of it goes to pieces, and drops no coat besides', () => {
    const f = film(room(30))
    expect(f.some((t) => t.broke)).toBe(true)
    expect(f.every((t) => t.coats === 0)).toBe(true)
  })

  it('a friend knocked out of the ice loses it too', () => {
    const s = room(4000, null)
    const p = spawnPlayer(s.w, 1, 14, 5.5)
    s.focus = [p]
    s.inputs = new Map([[1, { moveX: 0.01 }]])
    s.before = (i) => {
      if (i === FROST) freeze(s.w, p)
      if (i === BLOW) {
        expect(p.fx?.frozen).toBeDefined()
        p.health!.iframes = 0
        inTick(s.w, () => expect(applyDamage(s.w, p, 5, 13, 5.5, 1, 0)).toBe(5))
      }
    }
    const f = film(s)
    expect(f.filter((t) => t.coats > 0).length).toBeGreaterThan(30)
    expect(f.every((t) => t.there && !t.broke)).toBe(true)
  })

  it('the news of the blow may come some ticks after the ice is gone, or several ticks in one picture', () => {
    for (const stride of [2, 3, 6]) expect(film(room(), { stride }).some((t) => t.coats === 1), `${stride}`).toBe(true)
  })

  it('with a steady picture they lie there and nothing flies', () => {
    const f = film(room(), { inspect: (v) => v.setSteady(true) })
    const lying = f.filter((t) => t.coats > 0).map((t) => JSON.stringify(t.chips.map((c) => [c.x, c.y])))
    expect(lying.length).toBeGreaterThan(30)
    expect(new Set(lying).size).toBe(1)
  })

  it('a room full of them does not fill the floor for good', () => {
    const s = room()
    const all = Array.from({ length: 30 }, (_, i) => spawnNpc(s.w, 'mutant', 2 + (i % 10) * 1.6, 2 + Math.floor(i / 10) * 2.4))
    for (const e of all) Object.assign(e, { speed: 0, health: { hp: 900, max: 900, iframes: 0 } })
    s.before = (i) => {
      if (i === FROST) all.forEach((e) => freeze(s.w, e))
      if (i === BLOW) inTick(s.w, () => all.forEach((e) => applyDamage(s.w, e, 14, e.pos.x - 1, e.pos.y, 1, 0)))
    }
    const f = film(s)
    expect(Math.max(...f.map((t) => t.coats))).toBe(12)
    expect(f.at(-1)!.coats).toBe(0)
  })
})
