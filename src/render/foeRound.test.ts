// The first thing they teach you on the lower decks is to look at what is coming
// at you. The second is that half of what is in the air is your own.

import { Graphics, Sprite, Texture } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { makeEntity, type Entity, type WeaponMod } from '../game/entity'
import { MODS, modMaxStacks } from '../game/data/mods'
import { spawnPlayer } from '../game/player'
import { spawnNpc } from '../game/populate'
import { serializeWorld } from '../game/serialize'
import { arm, runTicks, walledRoom, worldFromRows } from '../game/testkit'
import type { InputCmd } from '../game/types'
import { isFoeRound } from '../game/whoseShot'
import { addEntity, type World } from '../game/world'
import { TILE_PX, type ArtRegistry } from './art'
import { BulletLayer } from './bullets'
import { composeBulletTraits } from './bulletVisuals'
import { FOE_ROUND, heartTint } from './foeRound'
import { SEATS, watch } from './tellsTestkit'
import { LANE } from './windupFx'

const blanks = { bulletCore: () => Texture.EMPTY, bulletGlow: () => Texture.EMPTY, themedBullet: () => undefined } as unknown as ArtRegistry

/** What is drawn: where each round of the station's is, and each of the party's. */
const drawn = (layer: BulletLayer) => {
  const all = layer.root.children.flatMap((c) => c.children)
  const at = (c: { x: number }): number => Math.round(c.x)
  const parts = all.filter((c): c is Graphics => c instanceof Graphics)
  return { theirs: parts.filter((_, i) => i % 3 === 0).map(at), ours: all.filter((c) => c instanceof Sprite).map(at), parts }
}
const room = (): World => worldFromRows(walledRoom(24, 12), { seed: 3 })
const rounds = (w: World): Entity[] => w.entities.filter((e) => e.archetype === 'projectile')
const bare = (e: Entity): Entity => Object.assign(e, { health: { ...e.health!, hp: 1e6, max: 1e6, iframes: 0 } })
const shoot = (aimX: number): Partial<InputCmd> => ({ attack: true, aimX, aimY: 0 })

/** A round in the air, as `by` would have fired it. */
const fired = (w: World, by: Entity, mods?: WeaponMod[], x = 6): Entity => {
  const e = makeEntity('projectile', 'projectile', x, 5, 0.15)
  e.projectile = { ownerId: by.id, damage: 5, ttl: 90, ...(mods ? { mods } : {}) }
  return addEntity(w, e)
}

describe('whose shot is that', () => {
  it.each(SEATS)('a diver, a warden, you and a friend all fire at once, on the %s\'s phone', (seat) => {
    const w = room()
    const [me, friend] = [bare(spawnPlayer(w, 0, 4.5, 3.5)), bare(spawnPlayer(w, 1, 4.5, 8.5))]
    for (const p of [me, friend]) arm(p, 'rivetDriver')
    for (const [who, y] of [['drowner', 3.5], ['warden', 8.5]] as const) Object.assign(bare(spawnNpc(w, who, 12.5, y)), { facing: Math.PI })
    const layer = new BulletLayer(blanks)
    const seen = { ours: 0, theirs: 0 }
    watch(w, seat).run(
      400,
      (view) => {
        layer.update(view.entities, 1, view.tick)
        const mine = rounds(w).filter((r) => [me.id, friend.id].includes(r.projectile!.ownerId))
        const now = drawn(layer)
        expect([now.ours.length, now.theirs.length], `tick ${w.tick}`).toEqual([mine.length, rounds(w).length - mine.length])
        seen.ours += now.ours.length
        seen.theirs += now.theirs.length
      },
      1,
      new Map([[0, shoot(1)], [1, shoot(1)]]),
    )
    expect(Math.min(seen.ours, seen.theirs)).toBeGreaterThan(20)
  })

  it('and it is the truth: what a creature fires at another creature hits you, if you are in the way', () => {
    const w = room()
    const you = bare(spawnPlayer(w, 0, 8.5, 5.5))
    const [warden, prey] = [spawnNpc(w, 'warden', 5.5, 5.5), spawnNpc(w, 'mutant', 11.5, 5.5)]
    for (const e of [warden, prey]) e.ai!.mode = 'idle'
    const shot = fired(w, warden)
    shot.pos = { x: 6.2, y: 5.5 }
    shot.vel.x = 14
    expect(isFoeRound(shot, (id) => w.byId.get(id))).toBe(true)
    runTicks(w, new Map(), 8)
    expect(you.health!.hp).toBeLessThan(1e6)
  })

  it.each(SEATS)('ADVERSARIAL: the shooter is dead before it lands: still theirs, on the %s\'s phone', (seat) => {
    const w = room()
    const diver = spawnNpc(w, 'drowner', 12.5, 5.5)
    fired(w, diver)
    diver.dead = true
    const screen = watch(w, seat)
    const layer = new BulletLayer(blanks)
    screen.run(3, (view) => {
      layer.update(view.entities, 1, view.tick)
      expect(drawn(layer)).toMatchObject({ theirs: [expect.any(Number)], ours: [] })
    })
    expect(w.byId.has(diver.id)).toBe(false)
  })

  it.each(SEATS)('ADVERSARIAL: a friend goes down, then drops off the network, with a shot in the air: still ours, on the %s\'s phone', (seat) => {
    const w = room()
    spawnPlayer(w, 0, 3.5, 3.5)
    const friend = spawnPlayer(w, 1, 4.5, 5.5)
    fired(w, friend)
    const screen = watch(w, seat)
    const layer = new BulletLayer(blanks)
    const look = (): void => {
      const view = screen.view()
      layer.update(view.entities, 1, view.tick)
      expect(drawn(layer)).toMatchObject({ theirs: [], ours: [expect.any(Number)] })
    }
    look()
    friend.playerCtl!.downed = { bleedTicks: 900, reviveProgress: 0 }
    look()
    w.entities = w.entities.filter((e) => e !== friend)
    w.byId.delete(friend.id)
    look()
  })

  it('ADVERSARIAL: the shards of a round belong to whoever fired it', () => {
    for (const [i, theirs] of [true, false].entries()) {
      const w = room()
      const by = i === 0 ? spawnNpc(w, 'drowner', 3.5, 9.5) : spawnPlayer(w, 0, 3.5, 9.5)
      const shell = fired(w, by)
      Object.assign(shell.projectile!, { ttl: 1, splinter: { count: 6, damage: 2, speed: 8, ttl: 9 } })
      runTicks(w, new Map(), 2)
      expect(rounds(w).length).toBe(6)
      const layer = new BulletLayer(blanks)
      layer.update(w.entities, 1, w.tick)
      expect(drawn(layer)[theirs ? 'theirs' : 'ours'].length).toBe(6)
    }
  })

  it('a shooter on another storey is still found', () => {
    const w = room()
    const p = spawnPlayer(w, 0, 3.5, 3.5)
    const shot = fired(w, p)
    const layer = new BulletLayer(blanks)
    layer.update([shot], 1, w.tick, w.entities)
    expect(drawn(layer).ours.length).toBe(1)
  })

  it('looking changes nothing: the saved world is the same to the byte', () => {
    const w = room()
    fired(w, spawnNpc(w, 'drowner', 12.5, 5.5))
    fired(w, spawnPlayer(w, 0, 3.5, 3.5))
    const before = JSON.stringify(serializeWorld(w))
    const layer = new BulletLayer(blanks)
    layer.update(watch(w, 'guest').view().entities, 1, w.tick)
    layer.update(w.entities, 1, w.tick)
    expect(JSON.stringify(serializeWorld(w))).toBe(before)
  })

  it('takes its drawing with it when it lands', () => {
    const w = room()
    const shot = fired(w, spawnNpc(w, 'drowner', 12.5, 5.5))
    const layer = new BulletLayer(blanks)
    layer.update(w.entities, 1, 1)
    expect(drawn(layer).parts.length).toBe(3)
    shot.dead = true
    layer.update(w.entities, 1, 2)
    expect(drawn(layer).parts.length).toBe(0)
    layer.update([fired(w, spawnNpc(w, 'drowner', 9.5, 5.5))], 1, 3) // and the next is drawn all the same
    expect(drawn(layer).parts[0].getLocalBounds().width).toBeGreaterThan(10)
  })
})

describe('the look of it', () => {
  const light = (c: number): number => (0.299 * (c >> 16) + 0.587 * ((c >> 8) & 255) + 0.114 * (c & 255)) / 255
  const builds: WeaponMod[][] = [[], ...Object.keys(MODS).flatMap((id) => [[{ id, stacks: 1 }], [{ id, stacks: modMaxStacks(id) }]]), Object.keys(MODS).map((id) => ({ id, stacks: modMaxStacks(id) }))]

  it('is never drawn past what hits you, ahead or to the side, whatever its gun was built with', () => {
    const reach = makeEntity('projectile', 'projectile', 0, 0, 0.15).radius * TILE_PX
    const w = room()
    const diver = spawnNpc(w, 'drowner', 3.5, 5.5)
    const draw = (mods: WeaponMod[], facing: number, tick: number): readonly Graphics[] => {
      const layer = new BulletLayer(blanks)
      layer.update([Object.assign(fired(w, diver, mods), { facing })], 1, tick, w.entities)
      return drawn(layer).parts
    }
    for (const mods of builds) {
      const shake = composeBulletTraits(mods).jitter * 1.6 // a wavering round is drawn a hair off
      for (const facing of [0, 1, Math.PI, -2.2]) {
        for (const tick of [1, 4, 9]) {
          const [hit] = draw([], facing, tick) // a plain round is drawn where it hits
          const parts = draw(mods, facing, tick)
          const [cos, sin] = [Math.cos(facing), Math.sin(facing)]
          parts.forEach((part, i) => {
            for (const [x, y] of FOE_ROUND[(['rim', 'body', 'heart'] as const)[i]]) {
              const ahead = (part.x - hit.x) * cos + (part.y - hit.y) * sin + x * part.scale.x
              const side = Math.abs((part.y - hit.y) * cos - (part.x - hit.x) * sin) + y * part.scale.y
              expect(Math.max(ahead, side), JSON.stringify(mods)).toBeLessThanOrEqual(reach + shake + 1e-6)
            }
          })
          // Its middle stays inside its body, however it throbs.
          expect(FOE_ROUND.heart[1][1] * parts[2].scale.y).toBeLessThan(FOE_ROUND.body[1][1] * parts[1].scale.y)
        }
      }
    }
  })

  it('keeps its rim and its warm body under every mod, and shows the mod in its middle', () => {
    const w = room()
    const diver = spawnNpc(w, 'drowner', 3.5, 5.5)
    for (const mods of builds) {
      const layer = new BulletLayer(blanks)
      layer.update([fired(w, diver, mods)], 1, 1, w.entities)
      const [rim, body, heart] = drawn(layer).parts
      expect([rim.tint, body.tint]).toEqual([LANE.shade, LANE.lit])
      expect(heart.tint).toBe(heartTint(composeBulletTraits(mods)))
      expect(light(heart.tint) - light(LANE.lit), JSON.stringify(mods)).toBeGreaterThan(0.05)
    }
  })

  it('reads without colour: the rim is darker than any deck, the middle lighter', () => {
    expect(light(LANE.shade)).toBeLessThan(0.1)
    expect(light(LANE.lit)).toBeGreaterThan(0.55)
    expect(light(LANE.hot)).toBeGreaterThan(0.9)
  })

  it('every part closes on itself, tip first', () => {
    for (const edge of Object.values(FOE_ROUND)) {
      expect(edge[0][1]).toBe(0)
      expect(edge.at(-1)![1]).toBe(0)
      expect(edge.map(([x]) => x)).toEqual(edge.map(([x]) => x).sort((a, b) => b - a))
    }
  })
})
