// Nobody sees the cook on the far side of the deck stir her pot, and the phone need not
// draw it. But she has to be stirring when you walk in.
//
// Two screens show one evening: one draws every body on the floor, the other those that
// are in the picture or near it. Wherever the camera goes, what it shows has to be the
// same, body for body, down to the lean of a shoulder.

import { describe, expect, it } from 'vitest'
import { Container, Graphics, Sprite } from 'pixi.js'
import { createEventLog } from '../app/eventLog'
import { NPCS } from '../game/data/npcs'
import { spawnNpc, populateWorld } from '../game/populate'
import { mulberry32 } from '../game/rng'
import { applyDamage, detonate, kill } from '../game/systems/combat'
import { blowReach, phaseAt } from '../game/systems/attackPhases'
import { spawnObject } from '../game/systems/objects'
import { addStatus } from '../game/systems/statusFx'
import { spawnPlayer } from '../game/player'
import { arm, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import { createWorld, type World } from '../game/world'
import { fakeArt, fakeWeapons, KINDS } from './animTestkit'
import { CHAR_PX, TILE_PX } from './art'
import { EntityViews } from './sprites'

const DRAWN = { attack: 4, hurt: 2, death: 6, aim: 2 }
/** Half of them have a drawn way to die, the others topple as they stood. */
const art = fakeArt(Object.fromEntries(KINDS.map((k, i) => [k, i % 2 ? DRAWN : {}])), {}, { mender: 'spore-drone' }, fakeWeapons(), CHAR_PX)
const [VW, VH] = [27 * TILE_PX, 13 * TILE_PX]
type Rect = { x: number; y: number; w: number; h: number }

const screen = (w: World, view?: Rect): { views: EntityViews; draw: (alpha: number) => void } => {
  const views = new EntityViews(art, { tumble: true, slam: true, skid: true, alert: true, roomClear: true, wallHits: true })
  views.setLevel(w.level)
  if (view) views.setSight({ view, brownout: false })
  return { views, draw: (alpha) => views.update(w.entities, alpha, w.tick, w.floor, log(w).entries) }
}
const logs = new WeakMap<World, ReturnType<typeof createEventLog>>()
const log = (w: World): ReturnType<typeof createEventLog> => logs.get(w) ?? logs.set(w, createEventLog()).get(w)!

/** Everything a screen draws that reaches into the glass, as it is drawn. */
const picture = (views: EntityViews, view: Rect): string[] => {
  const r = (n: number): number => Math.round(n * 1e6) / 1e6
  return views.root.children
    .filter((c: Container) => {
      if (!c.visible || c.alpha <= 0) return false
      const b = c instanceof Graphics ? c.getLocalBounds() : undefined
      const [w, h] = c instanceof Sprite ? [c.texture.width * Math.abs(c.scale.x), c.texture.height * Math.abs(c.scale.y)] : [0, 0]
      const box = b ? { x: b.x + c.x, y: b.y + c.y, w: b.width, h: b.height } : { x: c.x - w, y: c.y - h, w: 2 * w, h: 2 * h }
      return box.x + box.w > view.x + TILE_PX && box.x < view.x + view.w - TILE_PX && box.y + box.h > view.y + TILE_PX && box.y < view.y + view.h - TILE_PX
    })
    .map((c) => {
      const at = [c.x, c.y, c.rotation, c.scale.x, c.scale.y, c.alpha, c.zIndex].map(r).join(' ')
      return c instanceof Sprite ? `${c.texture.label ?? ''} ${at} ${c.tint} ${r(c.anchor.x)} ${r(c.anchor.y)}` : `lines ${at} ${JSON.stringify((c as Graphics).getLocalBounds())}`
    })
    .sort()
}

/** One evening on two screens. `walk` says where the camera is; answers how much was seen. */
const evening = (w: World, ticks: number, walk: (t: number) => { x: number; y: number }, happens: (t: number) => void, frames = 2): { seen: number; spared: number } => {
  const view: Rect = { x: 0, y: 0, w: VW + 2 * TILE_PX, h: VH + 2 * TILE_PX }
  const [all, near] = [screen(w), screen(w, view)]
  let [seen, spared] = [0, 0]
  for (let t = 0; t < ticks; t++) {
    happens(t)
    runTicks(w, new Map([[0, {}]]), 1)
    log(w).afterTick(w.tick, w.events)
    for (let f = 0; f < frames; f++) {
      const c = walk(t + f / frames)
      view.x = c.x * TILE_PX - VW / 2 - TILE_PX
      view.y = c.y * TILE_PX - VH / 2 - TILE_PX
      for (const s of [all, near]) s.draw(f / frames)
      const [a, b] = [picture(all.views, view), picture(near.views, view)]
      expect(b, `tick ${t}.${f}`).toEqual(a)
      seen += a.length
      spared += all.views.root.children.filter((k) => k.visible).length - near.views.root.children.filter((k) => k.visible).length
    }
  }
  return { seen, spared }
}

describe('a body out of sight', () => {
  it('is in full swing when the camera comes: a floor of people, a camera on the run', () => {
    for (const seed of [1, 2, 3]) {
      const w = createWorld(seed, 4)
      populateWorld(w)
      if (!w.entities.some((e) => e.playerCtl)) spawnPlayer(w, 0, w.level.spawn.x, w.level.spawn.y)
      const me = w.entities.find((e) => e.playerCtl)!
      me.health!.hp = me.health!.max = 1e6
      w.alarm = 3
      const rng = mulberry32(seed)
      const { seen, spared } = evening(
        w,
        150,
        (t) => ({ x: w.level.w * (0.5 + 0.45 * Math.sin(t / 17 + seed)), y: w.level.h * (0.5 + 0.45 * Math.cos(t / 23)) }),
        () => {
          const one = w.entities[Math.floor(rng.next() * w.entities.length)]
          if (one.ai && !one.dead && rng.chance(0.5)) {
            if (rng.chance(0.3)) kill(w, one)
            else one.vel = { x: (rng.next() - 0.5) * 30, y: (rng.next() - 0.5) * 30 }
          }
        },
      )
      expect(seen).toBeGreaterThan(2000)
      expect(spared).toBeGreaterThan(seen)
    }
  }, 60_000)

  it('nor does a cut of the camera find an empty room', () => {
    const w = worldFromRows(walledRoom(120, 30), { hostile: true })
    spawnPlayer(w, 0, 10, 15)
    for (let i = 0; i < 60; i++) {
      const e = spawnNpc(w, KINDS[1 + (i % (KINDS.length - 1))], 3 + ((i * 37) % 114), 3 + ((i * 11) % 24))
      if (i % 3 === 0) arm(e, 'rivetDriver')
    }
    for (let i = 0; i < 60; i++) spawnObject(w, 'crate', 2.5 + ((i * 53) % 115), 2.5 + ((i * 7) % 25))
    const { seen, spared } = evening(w, 120, (t) => ({ x: [15, 60, 105][Math.floor(t / 7) % 3], y: 15 }), () => {})
    expect(seen).toBeGreaterThan(3000)
    expect(spared).toBeGreaterThan(3000)
  }, 60_000)

  it('and one that dies there is thrown into the picture all the same', () => {
    const w = worldFromRows(walledRoom(80, 30), { hostile: false })
    spawnPlayer(w, 0, 20, 15)
    // The glass ends at 33.5: they stand well past it, and a blast sends them back.
    const crowd = Array.from({ length: 12 }, (_, i) => spawnNpc(w, ['mutant', 'drowner', 'mender'][i % 3], 37.6 + (i % 4) * 0.9, 12 + Math.floor(i / 4) * 2.5))
    for (const [i, e] of crowd.entries()) if (i % 2) e.facing = Math.PI
    for (const [i, e] of crowd.entries()) if (i % 3 === 0) addStatus(w, e, 'burning', 300)
    const { spared } = evening(w, 60, (t) => ({ x: 20 + Math.max(0, t - 20) * 0.25, y: 15 }), (t) => {
      if (t === 10) for (const e of crowd) applyDamage(w, e, 1e4, 60, 15, 12, w.entities[0].id)
      if (t === 12) detonate(w, 41, 15, 3, 1e4, w.entities[0].id)
    })
    expect(spared).toBeGreaterThan(0)
  })

  it('and no blow reaches into the picture from one that is not drawn', () => {
    const w = worldFromRows(walledRoom(80, 30), { hostile: false })
    const me = spawnPlayer(w, 0, 20, 15)
    // The glass ends at 33.5. Behind it, one deeper than the next, they lift their fists.
    const line = Array.from({ length: 24 }, (_, i) => spawnNpc(w, 'brute', 33 + i * 0.4, 3 + i))
    const { spared } = evening(w, 40, () => ({ x: 20, y: 15 }), (t) => {
      me.health!.hp = me.health!.max
      for (const e of line) {
        e.facing = Math.PI
        e.ai!.attack = phaseAt(NPCS.brute.attack!, 'windup', t - (t % 20))
      }
    })
    expect(spared).toBeGreaterThan(100)
    // And whoever learns a longer blow has to be drawn from farther off.
    for (const [kind, { attack }] of Object.entries(NPCS)) if (attack) expect(blowReach(spawnNpc(w, kind, 9, 9), attack) + attack.lane, kind).toBeLessThan(4)
  })
})
