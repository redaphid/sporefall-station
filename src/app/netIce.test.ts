// Odile hosts and has the winter gun. What breaks on her phone has to break on Bram's:
// the news of it and the body's absence travel in different packets.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Texture } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { applyDamage } from '../game/systems/combat'
import { freeze } from '../game/systems/interactions'
import { spawnNpc } from '../game/populate'
import { walledRoom, worldFromRows } from '../game/testkit'
import type { World } from '../game/world'
import { fakeArt } from '../render/animTestkit'
import { CHAR_PX, type ArtRegistry } from '../render/art'
import { decodePng } from '../render/pngTestkit'
import { EntityViews } from '../render/sprites'
import { coopRig, FRAME } from './earshotTestkit'

const TICK = 2 * FRAME
const png = decodePng(readFileSync(join(process.cwd(), 'public', 'themes', 'swampspace', 'chars', 'frog-settler-e-idle.png')))
const art: ArtRegistry = { ...fakeArt({}, {}, {}, undefined, CHAR_PX), bodyPixels: () => ({ data: png.rgba, w: png.width, h: png.height }) }
interface Ice {
  pieces: { sprite: { texture: Texture }; at: (t: number) => { x: number; y: number } }[]
}
interface Ghost {
  id: number
  ice?: Ice
}
const told = (ice: Ice): string => ice.pieces.map(({ sprite: s, at }) => `${s.texture.width}x${s.texture.height}>${at(99).x.toFixed(3)},${at(99).y.toFixed(3)}`).join(' ')

/** Two dozen of them, frozen and struck one after the other. The tough ones live. */
const evening = async (late = false, tough = false) => {
  const rig = await coopRig({ makeWorld: (seed): World => worldFromRows(walledRoom(40, 12), { seed, hostile: false }) })
  const w = rig.hostSession.world
  const phones = { host: new EntityViews(art, { tumble: true, slam: true }), guest: new EntityViews(art, { tumble: true, slam: true }) }
  const broke = { host: new Map<number, string>(), guest: new Map<number, string>() }
  const coats = { host: new Set<string>(), guest: new Set<string>() }
  for (const who of ['host', 'guest'] as const) {
    phones[who].setLevel(w.level)
    rig[who].readers.push((view) => {
      phones[who].update(view.entities, 0.5, view.tick, view.floor, view.eventLog)
      const seen = phones[who] as unknown as { ghosts: Ghost[]; coats: { ice: Ice }[] }
      for (const g of seen.ghosts) if (!broke[who].has(g.id)) broke[who].set(g.id, g.ice ? told(g.ice) : 'fell')
      for (const c of seen.coats) coats[who].add(told(c.ice))
    })
  }
  const ids: number[] = []
  let ticks = 0
  const tick = async (): Promise<void> => {
    rig.host.frame(TICK)
    if (!late || ++ticks % 4 === 0) await rig.deliver()
    rig.guest.frame(TICK)
  }
  for (let i = 0; i < 24; i++) {
    // Near enough for a guest to be told of them at all.
    const e = spawnNpc(w, 'mutant', 6 + (i % 8) * 1.2, 3.3 + (i % 3) * 2)
    Object.assign(e, { speed: 0 })
    e.health = tough ? { hp: 900, max: 900, iframes: 0 } : { hp: 10, max: 24, iframes: 0 }
    ids.push(e.id)
    for (let t = 0; t < 14; t++) {
      if (t === 8) freeze(w, e)
      // Every third of a snapshot in turn: a blow may fall just before one, or just after.
      if (t === 10 + (i % 3)) strike(w, () => applyDamage(w, e, 14, e.pos.x - 1, e.pos.y + (i % 2), 1, 0))
      await tick()
    }
  }
  for (let t = 0; t < 12; t++) await tick() // the last of it is still in the air
  return { broke, coats, ids }
}
/** Inside the coming tick: what is said between two ticks is lost. */
const strike = (w: World, act: () => void): void => {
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

describe('two phones, one winter', () => {
  it('whoever breaks on the one breaks on the other, into the same pieces, in the same places', async () => {
    const { broke, coats, ids } = await evening()
    expect(coats.host.size + coats.guest.size).toBe(0) // no chips off one that is about to break
    expect(ids.filter((id) => broke.host.get(id)?.includes('x')).length).toBe(ids.length)
    expect(ids.map((id) => broke.guest.get(id))).toEqual(ids.map((id) => broke.host.get(id)))
  })

  it('and what comes off the tough ones comes off on both, also in lumps', async () => {
    for (const late of [false, true]) {
      const { broke, coats, ids } = await evening(late, true)
      expect(broke.host.size + broke.guest.size).toBe(0)
      expect(coats.host.size).toBe(ids.length)
      expect([...coats.guest].sort()).toEqual([...coats.host].sort())
    }
  })

  it('also when the air delivers in lumps', async () => {
    const { broke, ids } = await evening(true)
    expect(ids.map((id) => broke.guest.get(id))).toEqual(ids.map((id) => broke.host.get(id)))
  })
})
